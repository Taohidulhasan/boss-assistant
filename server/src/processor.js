// The assistant's jobs: read each new message, fetch Sage documents, prepare drafts,
// and send ONLY when the boss approves a task.
import { db, createTask, touchTask, parseJSON, log, getSetting } from "./db.js";
import { analyzeMessage } from "./ai.js";
import { contactForSender, matchContacts } from "./contacts.js";
import * as sage from "./connectors/sage.js";
import { sendEmail } from "./connectors/email.js";
import { sendWhatsApp, normaliseNumber } from "./connectors/whatsapp.js";
import { notify } from "./push.js";

const label = (ch) => ({ gmail: "Gmail", outlook: "Outlook", imap: "Email", whatsapp: "WhatsApp" }[ch] || ch);

function ensureContact(channel, fromName, fromAddr) {
  let c = contactForSender(channel, fromAddr);
  if (c) return c;
  const name = fromName || fromAddr;
  if (!name) return null;
  const r = channel === "whatsapp"
    ? db.prepare("INSERT INTO contacts(name, whatsapp, notes) VALUES(?,?,?)").run(name, normaliseNumber(fromAddr), "Added automatically from WhatsApp")
    : db.prepare("INSERT INTO contacts(name, email, notes) VALUES(?,?,?)").run(name, fromAddr, `Added automatically from ${label(channel)}`);
  return db.prepare("SELECT * FROM contacts WHERE id = ?").get(Number(r.lastInsertRowid));
}

// Which Sage customer is this? Saved link first, then search by name / email.
export async function resolveSageCustomer(contact, fallbackName) {
  if (contact?.sage_ref) return { customer: { ref: contact.sage_ref, name: contact.name }, candidates: [] };
  const queries = [contact?.name, fallbackName, contact?.email?.split("@")[1]?.split(".")[0]].filter(Boolean);
  for (const q of queries) {
    const list = await sage.findCustomers(q);
    if (list.length === 1) return { customer: list[0], candidates: list };
    if (list.length > 1) {
      const exact = list.find((c) => c.email && contact?.email && c.email.toLowerCase() === contact.email.toLowerCase());
      if (exact) return { customer: exact, candidates: list };
      return { customer: null, candidates: list.slice(0, 8) };
    }
  }
  return { customer: null, candidates: [] };
}

export async function prepareDocuments(task, payload, customer) {
  const docs = await sage.fetchDocuments({ customer, type: payload.document.type, which: payload.document.which, invoiceNumbers: payload.document.invoice_numbers });
  payload.files = docs;
  payload.customer = customer;
  payload.needsCustomer = false;
  payload.error = null;
  if (task.contact_id && customer.ref) db.prepare("UPDATE contacts SET sage_ref = COALESCE(sage_ref, ?) WHERE id = ?").run(customer.ref, task.contact_id);
  const labels = docs.map((d) => d.label).join(", ");
  const who = customer.name || customer.ref;
  touchTask(task.id, { payload: JSON.stringify(payload), title: labels.includes(who) ? labels : `${labels} for ${who}` });
}

export async function handleIncoming(account, channel, m) {
  const exists = db.prepare("SELECT id FROM messages WHERE channel = ? AND external_id = ?").get(channel, m.externalId);
  if (exists) return null;
  const contact = ensureContact(channel, m.fromName, m.fromAddr);
  const ins = db.prepare(`INSERT INTO messages(account_id, channel, external_id, thread_id, from_name, from_addr, subject, body, received_at, contact_id, meta)
    VALUES(?,?,?,?,?,?,?,?,?,?,?)`).run(account?.id ?? null, channel, m.externalId, m.threadId || null, m.fromName || "", m.fromAddr || "", m.subject || "",
    m.body || "", m.receivedAt || new Date().toISOString(), contact?.id ?? null, JSON.stringify({ ...(m.meta || {}), threadId: m.threadId }));
  const messageId = Number(ins.lastInsertRowid);

  let a;
  try {
    a = await analyzeMessage({ channel: label(channel), fromName: m.fromName, fromAddr: m.fromAddr, subject: m.subject, body: m.body, contactName: contact?.name });
  } catch (e) {
    log(`Could not analyse message ${messageId}: ${e.message}`);
    a = { category: "other", needs_reply: true, urgency: "normal", summary: (m.subject || m.body || "").slice(0, 140), document_request: { type: "none", which: "none", invoice_numbers: [] }, draft_reply: "" };
  }
  db.prepare("UPDATE messages SET analysis = ? WHERE id = ?").run(JSON.stringify(a), messageId);
  const who = contact?.name || m.fromName || m.fromAddr;

  if (a.document_request?.type && a.document_request.type !== "none") {
    const payload = { channel, document: a.document_request, draft: a.draft_reply, summary: a.summary, files: [], needsCustomer: true, candidates: [] };
    const taskId = createTask({ kind: "send_document", title: `${who} asked for ${a.document_request.type === "statement" ? "a statement" : "an invoice"}`, message_id: messageId, contact_id: contact?.id, payload });
    const task = db.prepare("SELECT * FROM tasks WHERE id = ?").get(taskId);
    try {
      if (!sage.sageConfigured()) throw new Error("Sage (sales dashboard) is not connected yet. Add it in Settings > Sage.");
      const { customer, candidates } = await resolveSageCustomer(contact, m.fromName);
      if (customer) await prepareDocuments(task, payload, customer);
      else { payload.candidates = candidates; payload.error = candidates.length ? "Several Sage customers match. Pick the right one." : "Couldn't find this customer in Sage. Pick or search."; touchTask(taskId, { payload: JSON.stringify(payload) }); }
    } catch (e) {
      payload.error = e.message;
      touchTask(taskId, { payload: JSON.stringify(payload) });
    }
    await notify({ title: `📄 ${who} wants ${a.document_request.type === "statement" ? "a statement" : "an invoice"}`, body: payload.files.length ? "Ready. Tap to check and send." : a.summary, url: `/#task-${taskId}`, tag: `task-${taskId}` });
  } else if (a.needs_reply && a.category !== "marketing") {
    const taskId = createTask({ kind: "reply", title: `Reply to ${who}`, message_id: messageId, contact_id: contact?.id, payload: { channel, draft: a.draft_reply, summary: a.summary } });
    await notify({ title: `${a.urgency === "high" ? "❗ " : ""}${label(channel)}: ${who}`, body: a.summary, url: `/#task-${taskId}`, tag: `task-${taskId}` });
  } else if (getSetting("notify_all", true) && a.category !== "marketing") {
    await notify({ title: `${label(channel)}: ${who}`, body: a.summary, url: "/#inbox" });
  }
  return messageId;
}

// ---------- the only place anything gets sent ----------
export async function approveTask(taskId, { text, fileIds, draftOnly = false, to, channel: chOverride } = {}) {
  const task = db.prepare("SELECT * FROM tasks WHERE id = ?").get(taskId);
  if (!task) throw new Error("Task not found.");
  if (task.status !== "pending" && task.status !== "failed") throw new Error(`Already ${task.status}.`);
  const p = parseJSON(task.payload, {});
  const msg = task.message_id ? db.prepare("SELECT * FROM messages WHERE id = ?").get(task.message_id) : null;
  const contact = task.contact_id ? db.prepare("SELECT * FROM contacts WHERE id = ?").get(task.contact_id) : null;
  const files = fileIds ?? (p.files || []).map((f) => f.fileId);
  const body = text ?? p.draft ?? p.text ?? "";
  const channel = chOverride || p.channel || msg?.channel;

  let result;
  try {
    if (channel === "whatsapp") {
      if (draftOnly) throw new Error("WhatsApp has no drafts. Use Send, or download the file and forward it yourself.");
      const number = to || msg?.from_addr || contact?.whatsapp;
      if (!number) throw new Error("No WhatsApp number for this contact.");
      result = await sendWhatsApp({ to: number, text: body, fileIds: files });
    } else {
      const account = msg?.account_id ? db.prepare("SELECT * FROM accounts WHERE id = ?").get(msg.account_id)
        : db.prepare("SELECT * FROM accounts WHERE type IN ('gmail','outlook','imap') AND status='connected' ORDER BY (type = ?) DESC, id LIMIT 1").get(channel === "outlook" ? "outlook" : "gmail");
      if (!account) throw new Error("No email account connected.");
      const address = to || msg?.from_addr || contact?.email;
      if (!address) throw new Error("No email address for this contact.");
      const subject = msg ? (/^re:/i.test(msg.subject) ? msg.subject : `Re: ${msg.subject || ""}`) : (p.subject || "From " + ((getSetting("business_profile", {}) || {}).name || "BD Trading"));
      const meta = parseJSON(msg?.meta, {});
      result = await sendEmail(account, { to: address, subject, text: body, fileIds: files, replyTo: msg ? meta : null, draftOnly });
    }
    touchTask(taskId, { status: draftOnly ? "done" : "sent", result });
    if (!draftOnly) {
      const kind = p.kind || (p.document?.type && p.document.type !== "none" ? p.document.type : null) || (msg ? "reply" : p.command?.action === "send_order_link" ? "order_link" : "message");
      db.prepare("INSERT INTO sent_log(kind,channel,contact_name,address,sage_ref,amount,task_id) VALUES(?,?,?,?,?,?,?)")
        .run(kind, channel === "whatsapp" ? "whatsapp" : "email", contact?.name || msg?.from_name || null,
          channel === "whatsapp" ? (to || msg?.from_addr || contact?.whatsapp || null) : (to || msg?.from_addr || contact?.email || null),
          p.sageRef || contact?.sage_ref || null, p.amount ?? null, taskId);
    }
    log(`${draftOnly ? "Draft saved" : "Sent"}: ${task.title} (${result})`);
    return result;
  } catch (e) {
    touchTask(taskId, { status: "failed", result: e.message });
    throw e;
  }
}

// ---------- voice / typed commands ----------
export async function prepareCommand(parsed, contactId) {
  const contact = db.prepare("SELECT * FROM contacts WHERE id = ?").get(contactId);
  if (!contact) throw new Error("Contact not found.");
  const channel = parsed.channel === "email" ? "email" : parsed.channel === "whatsapp" ? "whatsapp" : (contact.whatsapp ? "whatsapp" : "email");
  const payload = { channel, command: parsed, files: [], text: parsed.message_text || "" };
  let title;
  if (parsed.action === "send_payment_request") {
    parsed = { ...parsed, document: { type: "statement", which: "unpaid", invoice_numbers: [] } };
    title = `Ask ${contact.name} for payment`;
    payload.command = parsed;
    payload.kind = "payment_request";
    payload.document = parsed.document;
    payload.amount = parsed.amount ?? null;
    payload.sageRef = contact.sage_ref || null;
    payload.text = parsed.message_text || `Hi ${contact.name.split(" ")[0]}, please find your statement attached. Please arrange payment of the balance at your earliest convenience. Thank you!`;
  } else if (parsed.action === "send_document") {
    title = `Send ${parsed.document.type === "statement" ? "statement" : (parsed.document.which === "latest" ? "last invoice" : "invoice")} to ${contact.name}`;
    payload.document = parsed.document;
    payload.text = parsed.message_text || `Hi ${contact.name.split(" ")[0]}, please find your ${parsed.document.type} attached. Thank you.`;
  } else if (parsed.action === "send_order_link") {
    title = `Send order link to ${contact.name}`;
  } else {
    title = `Message ${contact.name}`;
  }
  const taskId = createTask({ kind: "voice_action", title, contact_id: contact.id, payload });
  if (parsed.action === "send_document" || parsed.action === "send_payment_request") {
    const task = db.prepare("SELECT * FROM tasks WHERE id = ?").get(taskId);
    try {
      const { customer, candidates } = await resolveSageCustomer(contact, contact.name);
      if (customer) await prepareDocuments(task, payload, customer);
      else { payload.needsCustomer = true; payload.candidates = candidates; payload.error = "Pick the right customer in Sage."; touchTask(taskId, { payload: JSON.stringify(payload) }); }
    } catch (e) { payload.error = e.message; touchTask(taskId, { payload: JSON.stringify(payload) }); }
  }
  return taskId;
}

export { matchContacts };
