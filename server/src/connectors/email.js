// Gmail + Outlook: read new mail, send replies (only after the boss approves), save drafts.
import fs from "node:fs";
import crypto from "node:crypto";
import { db } from "../db.js";
import { accessToken } from "./oauth.js";
import { pollImap, imapSend } from "./imap.js";

// ---------- helpers ----------
const b64url = (s) => Buffer.from(s).toString("base64url");
function encodeHeader(s = "") { return /[^\x20-\x7e]/.test(s) ? `=?UTF-8?B?${Buffer.from(s).toString("base64")}?=` : s; }

export function buildMime({ from, to, subject, text, inReplyTo, references, attachments = [] }) {
  const boundary = "b_" + crypto.randomBytes(8).toString("hex");
  const head = [
    from ? `From: ${from}` : null,
    `To: ${to}`,
    `Subject: ${encodeHeader(subject)}`,
    inReplyTo ? `In-Reply-To: ${inReplyTo}` : null,
    references ? `References: ${references}` : null,
    "MIME-Version: 1.0",
  ].filter(Boolean);
  const textPart = `Content-Type: text/plain; charset="UTF-8"\r\nContent-Transfer-Encoding: base64\r\n\r\n${Buffer.from(text || "").toString("base64").replace(/.{76}/g, "$&\r\n")}`;
  if (!attachments.length) return [...head, textPart].join("\r\n");
  const parts = [textPart, ...attachments.map((a) =>
    `Content-Type: ${a.mime || "application/pdf"}; name="${a.name}"\r\nContent-Disposition: attachment; filename="${a.name}"\r\nContent-Transfer-Encoding: base64\r\n\r\n${a.data.toString("base64").replace(/.{76}/g, "$&\r\n")}`)];
  return [...head, `Content-Type: multipart/mixed; boundary="${boundary}"`, "", ...parts.map((p) => `--${boundary}\r\n${p}`), `--${boundary}--`].join("\r\n");
}

export function loadAttachments(fileIds = []) {
  return fileIds.map((id) => {
    const f = db.prepare("SELECT * FROM files WHERE id = ?").get(id);
    if (!f) throw new Error(`Attachment ${id} is missing.`);
    return { name: f.name, mime: f.mime, data: fs.readFileSync(f.path) };
  });
}

function htmlToText(html = "") {
  return html.replace(/<style[\s\S]*?<\/style>/gi, "").replace(/<br\s*\/?>/gi, "\n").replace(/<\/p>/gi, "\n\n")
    .replace(/<[^>]+>/g, "").replace(/&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#39;/g, "'").replace(/&quot;/g, '"')
    .replace(/\n{3,}/g, "\n\n").trim();
}
// Drop quoted history so the AI reads only the new part of the email.
function stripQuoted(text = "") {
  const cut = text.search(/\n(On .{5,200} wrote:|-{2,} ?Original Message|From: .+\nSent: )/i);
  return (cut > 0 ? text.slice(0, cut) : text).trim();
}

// ---------- Gmail ----------
const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me";

async function gfetch(account, path, opts = {}) {
  const token = await accessToken(account);
  const res = await fetch(GMAIL + path, { ...opts, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(opts.headers || {}) } });
  if (!res.ok) throw new Error(`Gmail error ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.status === 204 ? null : res.json();
}

function gmailBody(payload) {
  let plain = "", html = "";
  (function walk(p) {
    if (!p) return;
    if (p.mimeType === "text/plain" && p.body?.data && !plain) plain = Buffer.from(p.body.data, "base64url").toString();
    if (p.mimeType === "text/html" && p.body?.data && !html) html = Buffer.from(p.body.data, "base64url").toString();
    (p.parts || []).forEach(walk);
  })(payload);
  return plain || htmlToText(html);
}

async function pollGmail(account) {
  const since = Number(account.cursor || Date.now());
  const after = Math.floor(since / 1000) - 60;
  const list = await gfetch(account, `/messages?q=${encodeURIComponent(`in:inbox -from:me after:${after}`)}&maxResults=25`);
  const out = [];
  let newest = since;
  for (const m of list.messages || []) {
    if (db.prepare("SELECT 1 FROM messages WHERE channel='gmail' AND external_id=?").get(m.id)) continue;
    const full = await gfetch(account, `/messages/${m.id}?format=full`);
    const internal = Number(full.internalDate);
    if (internal < since) continue;
    newest = Math.max(newest, internal);
    const h = Object.fromEntries((full.payload.headers || []).map((x) => [x.name.toLowerCase(), x.value]));
    const fromMatch = (h.from || "").match(/^(.*?)\s*<(.+)>$/);
    out.push({
      externalId: m.id, threadId: full.threadId,
      fromName: (fromMatch ? fromMatch[1] : "").replace(/"/g, ""), fromAddr: fromMatch ? fromMatch[2] : h.from,
      subject: h.subject || "", body: stripQuoted(gmailBody(full.payload)),
      receivedAt: new Date(internal).toISOString(),
      meta: { messageIdHeader: h["message-id"], references: h.references },
    });
  }
  db.prepare("UPDATE accounts SET cursor = ? WHERE id = ?").run(String(newest), account.id);
  return out;
}

async function gmailSend(account, { to, subject, text, attachments, replyTo, draftOnly }) {
  const mime = buildMime({ from: account.address, to, subject, text, attachments,
    inReplyTo: replyTo?.messageIdHeader, references: [replyTo?.references, replyTo?.messageIdHeader].filter(Boolean).join(" ") });
  const message = { raw: b64url(mime), ...(replyTo?.threadId ? { threadId: replyTo.threadId } : {}) };
  if (draftOnly) { await gfetch(account, "/drafts", { method: "POST", body: JSON.stringify({ message }) }); return "Saved to Gmail drafts."; }
  await gfetch(account, "/messages/send", { method: "POST", body: JSON.stringify(message) });
  return `Sent from ${account.address}.`;
}

// ---------- Outlook (Microsoft Graph) ----------
const GRAPH = "https://graph.microsoft.com/v1.0/me";

async function mfetch(account, path, opts = {}) {
  const token = await accessToken(account);
  const res = await fetch(path.startsWith("http") ? path : GRAPH + path, { ...opts, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(opts.headers || {}) } });
  if (!res.ok) throw new Error(`Outlook error ${res.status}: ${(await res.text()).slice(0, 200)}`);
  return res.status === 202 || res.status === 204 ? null : res.json();
}

async function pollOutlook(account) {
  const since = account.cursor || new Date().toISOString();
  const q = new URLSearchParams({
    $filter: `receivedDateTime gt ${since}`, $orderby: "receivedDateTime asc", $top: "25",
    $select: "id,subject,from,receivedDateTime,body,conversationId",
  });
  const data = await mfetch(account, `/mailFolders/inbox/messages?${q}`, { headers: { Prefer: 'outlook.body-content-type="text"' } });
  const out = [];
  let newest = since;
  for (const m of data.value || []) {
    newest = m.receivedDateTime > newest ? m.receivedDateTime : newest;
    if ((m.from?.emailAddress?.address || "").toLowerCase() === (account.address || "").toLowerCase()) continue;
    out.push({
      externalId: m.id, threadId: m.conversationId,
      fromName: m.from?.emailAddress?.name || "", fromAddr: m.from?.emailAddress?.address || "",
      subject: m.subject || "", body: stripQuoted(m.body?.contentType === "html" ? htmlToText(m.body.content) : m.body?.content || ""),
      receivedAt: m.receivedDateTime, meta: { graphId: m.id },
    });
  }
  db.prepare("UPDATE accounts SET cursor = ? WHERE id = ?").run(newest, account.id);
  return out;
}

async function outlookSend(account, { to, subject, text, attachments, replyTo, draftOnly }) {
  let draftId;
  if (replyTo?.graphId) {
    const d = await mfetch(account, `/messages/${replyTo.graphId}/createReply`, { method: "POST", body: "{}" });
    draftId = d.id;
    await mfetch(account, `/messages/${draftId}`, { method: "PATCH", body: JSON.stringify({ body: { contentType: "text", content: text } }) });
  } else {
    const d = await mfetch(account, "/messages", { method: "POST", body: JSON.stringify({
      subject, body: { contentType: "text", content: text },
      toRecipients: to.split(",").map((a) => ({ emailAddress: { address: a.trim() } })) }) });
    draftId = d.id;
  }
  for (const a of attachments) {
    await mfetch(account, `/messages/${draftId}/attachments`, { method: "POST", body: JSON.stringify({
      "@odata.type": "#microsoft.graph.fileAttachment", name: a.name, contentType: a.mime, contentBytes: a.data.toString("base64") }) });
  }
  if (draftOnly) return "Saved to Outlook drafts.";
  await mfetch(account, `/messages/${draftId}/send`, { method: "POST", body: "{}" });
  return `Sent from ${account.address}.`;
}

// ---------- public ----------
export async function pollAccount(account) {
  if (account.type === "gmail") return pollGmail(account);
  if (account.type === "outlook") return pollOutlook(account);
  if (account.type === "imap") return pollImap(account);
  return [];
}

export async function sendEmail(account, opts) {
  const attachments = loadAttachments(opts.fileIds || []);
  const args = { ...opts, attachments };
  if (account.type === "gmail") return gmailSend(account, args);
  if (account.type === "outlook") return outlookSend(account, args);
  if (account.type === "imap") return imapSend(account, args);
  throw new Error("Not an email account.");
}

export async function fetchProfileAddress(type, tokens) {
  if (type === "outlook") {
    const res = await fetch(GRAPH, { headers: { Authorization: `Bearer ${tokens.access_token}` } });
    const me = await res.json();
    return me.mail || me.userPrincipalName || "";
  }
  const res = await fetch(`${GMAIL}/profile`, { headers: { Authorization: `Bearer ${tokens.access_token}` } });
  return (await res.json()).emailAddress || "";
}
