// The assistant's "brain": reads messages, drafts replies, understands voice commands.
// Uses Claude through the official Anthropic SDK. If no API key is set, falls back to
// simple keyword rules so the app still works for testing.
import Anthropic from "@anthropic-ai/sdk";
import { config } from "./config.js";
import { db, getSetting } from "./db.js";

export const MODELS = {
  "claude-opus-5-5": { label: "Best quality (Claude Opus 5.5)", inPerM: 4.0, outPerM: 20.0 },
  "claude-haiku-5-5": { label: "Budget (Claude Haiku 5.5)", inPerM: 0.1, outPerM: 0.5 },
};
export const DEFAULT_MODEL = "claude-opus-5-5";

let client = null;
function getClient() {
  const key = getSetting("anthropic_api_key") || config.anthropicApiKey;
  if (!key) return null;
  if (!client || client.apiKey !== key) client = new Anthropic({ apiKey: key });
  return client;
}
export function aiEnabled() { return !!getClient(); }

function currentModel() {
  const m = getSetting("ai_model", DEFAULT_MODEL);
  return MODELS[m] ? m : DEFAULT_MODEL;
}

function recordUsage(model, purpose, usage) {
  if (!usage) return;
  const price = MODELS[model] || MODELS[DEFAULT_MODEL];
  const input = (usage.input_tokens || 0) + (usage.cache_creation_input_tokens || 0) + (usage.cache_read_input_tokens || 0);
  const output = usage.output_tokens || 0;
  const cost = (input * price.inPerM + output * price.outPerM) / 1e6;
  db.prepare("INSERT INTO ai_usage(model,purpose,input_tokens,output_tokens,cost_usd) VALUES(?,?,?,?,?)")
    .run(model, purpose, input, output, cost);
}

function businessContext() {
  const p = getSetting("business_profile", {}) || {};
  return [
    `Business: ${p.name || "BD Trading"} (Ireland). The user is the owner ("the boss").`,
    p.about ? `About the business: ${p.about}` : "",
    p.orderLink ? `Online order link: ${p.orderLink}` : "",
    `Sign replies as: ${p.signOff || "Kind regards,\n" + (p.ownerName || "") }`.trim(),
    p.tone ? `Preferred tone: ${p.tone}` : "Preferred tone: friendly, short, professional. Many customers are South Asian shop owners; it's normal to address them warmly (e.g. 'bhai').",
  ].filter(Boolean).join("\n");
}

// One structured call: returns parsed JSON that matches `schema`.
async function structuredCall({ purpose, system, user, schema, effort = "low", maxTokens = 4000 }) {
  const c = getClient();
  const model = currentModel();
  const params = {
    model,
    max_tokens: maxTokens,
    system,
    messages: [{ role: "user", content: user }],
    output_config: { effort, format: { type: "json_schema", schema } },
  };
  let res;
  if (model === "claude-opus-5-5") {
    // If Opus declines for policy reasons, let the API retry on a suitable model automatically.
    res = await c.beta.messages.create({ ...params, betas: ["server-side-fallback-2026-07-01"], fallbacks: "default" });
  } else {
    res = await c.messages.create(params);
  }
  recordUsage(model, purpose, res.usage);
  if (res.stop_reason === "refusal") throw new Error("The AI declined this request.");
  if (res.stop_reason === "max_tokens") throw new Error("The AI reply was cut off.");
  const text = res.content.filter((b) => b.type === "text").map((b) => b.text).join("");
  return JSON.parse(text);
}

// ---------- 1. Read an incoming email / WhatsApp message ----------

const analysisSchema = {
  type: "object",
  additionalProperties: false,
  required: ["category", "needs_reply", "urgency", "summary", "document_request", "draft_reply"],
  properties: {
    category: { type: "string", enum: ["invoice_request", "statement_request", "order", "payment", "question", "complaint", "marketing", "personal", "other"] },
    needs_reply: { type: "boolean" },
    urgency: { type: "string", enum: ["high", "normal", "low"] },
    summary: { type: "string", description: "One short sentence for the boss." },
    document_request: {
      type: "object",
      additionalProperties: false,
      required: ["type", "which", "invoice_numbers"],
      properties: {
        type: { type: "string", enum: ["none", "invoice", "statement"] },
        which: { type: "string", enum: ["none", "latest", "specific", "unpaid", "all"] },
        invoice_numbers: { type: "array", items: { type: "string" } },
      },
    },
    draft_reply: { type: "string", description: "Suggested reply text, or empty if no reply is needed." },
  },
};

export async function analyzeMessage({ channel, fromName, fromAddr, subject, body, contactName }) {
  if (!aiEnabled()) return ruleBasedAnalysis({ subject, body });
  const system = `You are the personal assistant of a small business owner. You read their incoming ${channel} messages, decide what each one needs, and draft replies for the owner to approve. Never invent facts such as prices, stock levels, amounts or dates; if the reply needs information you don't have, write the reply so the owner can fill it in, using [square brackets] for blanks.
If the sender asks for an invoice or statement, set document_request and draft a short reply that says the document is attached.
${businessContext()}`;
  const user = `From: ${fromName || ""} <${fromAddr || ""}>${contactName ? ` (saved contact: ${contactName})` : ""}
${subject ? `Subject: ${subject}\n` : ""}
Message:
"""
${(body || "").slice(0, 12000)}
"""`;
  return structuredCall({ purpose: "analyze", system, user, schema: analysisSchema });
}

function ruleBasedAnalysis({ subject = "", body = "" }) {
  const t = `${subject} ${body}`.toLowerCase();
  const isStatement = /statement/.test(t);
  // Only numbers clearly marked as invoice/order numbers (ignore dates and phone numbers).
  const numbers = [...t.matchAll(/\b(?:invoice|inv|so|sales order)\s*(?:no\.?|number|num|#)?\s*[#:.-]?\s*(\d{3,})\b/g)].map((m) => m[1]).slice(0, 3);
  const isInvoice = !isStatement && (/invoice|\binv\b|bill\b|receipt/.test(t) || numbers.length > 0);
  const docType = isStatement ? "statement" : isInvoice ? "invoice" : "none";
  return {
    category: isStatement ? "statement_request" : isInvoice ? "invoice_request" : /order/.test(t) ? "order" : "other",
    needs_reply: docType !== "none" || /\?/.test(t),
    urgency: /urgent|asap|today/.test(t) ? "high" : "normal",
    summary: (subject || body).slice(0, 120),
    document_request: {
      type: docType,
      which: docType === "none" ? "none" : numbers.length && isInvoice ? "specific" : isStatement ? "unpaid" : "latest",
      invoice_numbers: isInvoice ? numbers : [],
    },
    draft_reply: docType !== "none" ? `Hi,\n\nPlease find your ${docType} attached.\n\nKind regards` : "",
  };
}

// ---------- 2. Understand a voice / typed command from the boss ----------

const commandSchema = {
  type: "object",
  additionalProperties: false,
  required: ["action", "contact_query", "channel", "message_text", "document", "reminder_text", "reminder_due_local", "todo_text", "todo_due_local", "period_days", "reply_to_boss"],
  properties: {
    action: { type: "string", enum: ["send_document", "send_payment_request", "send_message", "send_order_link", "create_reminder", "add_todo", "call_customer", "todays_calls", "list_debtors", "sent_report", "insurance_check", "whatsapp_pending", "email_summary", "list_todos", "unknown"] },
    contact_query: { type: "string", description: "Name or nickname of the person, as spoken. Empty if none." },
    channel: { type: "string", enum: ["whatsapp", "email", "any"] },
    message_text: { type: "string", description: "Text to send for send_message / send_order_link." },
    document: {
      type: "object",
      additionalProperties: false,
      required: ["type", "which", "invoice_numbers"],
      properties: {
        type: { type: "string", enum: ["none", "invoice", "statement"] },
        which: { type: "string", enum: ["none", "latest", "specific", "unpaid", "all"] },
        invoice_numbers: { type: "array", items: { type: "string" } },
      },
    },
    reminder_text: { type: "string" },
    reminder_due_local: { type: "string", description: "Local date-time YYYY-MM-DDTHH:mm in the boss's time zone, or empty." },
    todo_text: { type: "string", description: "For add_todo: the task, without the due date words." },
    todo_due_local: { type: "string", description: "For add_todo: local YYYY-MM-DDTHH:mm, or empty if no date was said." },
    period_days: { type: "integer", description: "For sent_report / insurance_check / email_summary: how many days back. 0 if not said." },
    reply_to_boss: { type: "string", description: "One short sentence confirming what you understood, or asking what's missing." },
  },
};

export async function parseCommand(text) {
  const now = new Date().toLocaleString("en-IE", { timeZone: config.timezone, dateStyle: "full", timeStyle: "short" });
  if (!aiEnabled()) return ruleBasedCommand(text);
  const p = getSetting("business_profile", {}) || {};
  const system = `You turn the business owner's spoken commands into actions. The owner speaks English mixed with Bengali/Hindi words; "bhai", "apa", "da" etc. are respectful suffixes that are part of how they name a contact (keep them in contact_query).
Actions:
- send_document: invoice or statement from Sage to a contact.
- send_payment_request: send a contact their statement AND ask them to pay (statement + payment reminder message).
- send_message: free text to a contact. send_order_link: send the order link to a contact.
- create_reminder: "remind me to ...". add_todo: "add task ...", "put on my list ...".
- call_customer: call a named person ("call Karim"). todays_calls: "who do I call today", "call customer" with no name.
- list_debtors: "who owes us money", "pending payments", "overdue customers".
- sent_report: "who did we send statements / overdue reminders / payment messages to in the last N weeks". Put the period in period_days (4 weeks = 28).
- insurance_check: "is any insurance pending / due". period_days 0 unless said.
- whatsapp_pending: "any WhatsApp requests", "check my WhatsApp groups / anything pending to send".
- email_summary: "any new emails", "what's in my inbox". list_todos: "what's on my list today".
"last invoice" means document.which = latest. If no time is given for a reminder, use 09:00. The current local time is ${now} (${config.timezone}).
${p.orderLink ? `Order link: ${p.orderLink}` : "No order link is configured yet."}
For send_order_link, write a short friendly message that includes the order link.
${businessContext()}`;
  return structuredCall({ purpose: "command", system, user: text, schema: commandSchema });
}

// Reads simple times without the AI: "tomorrow at 3", "friday 10am", "in 2 hours", "at 15:30".
// Returns { due: "YYYY-MM-DDTHH:mm" local time or "", rest: the text with the time words removed }.
export function ruleTime(text, now = new Date()) {
  let rest = String(text || "");
  const t = rest.toLowerCase();
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", { timeZone: config.timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "short" })
    .formatToParts(now).map((x) => [x.type, x.value]));
  const cut = (re) => { rest = rest.replace(re, " ").replace(/\s+/g, " ").trim(); };
  const fmt = (d, h, m) => `${d.toISOString().slice(0, 10)}T${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
  const nowH = Number(p.hour), nowM = Number(p.minute);
  const day = (offset) => new Date(Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day) + offset));

  const inM = t.match(/\bin (\d+|an?|half an) (min(?:ute)?s?|hours?)\b/);
  if (inM) {
    const n = inM[1] === "half an" ? 30 : /^an?$/.test(inM[1]) ? 1 : Number(inM[1]);
    const mins = /^min/.test(inM[2]) ? n : n * 60;
    const total = nowH * 60 + nowM + mins;
    cut(/\bin (\d+|an?|half an) (min(?:ute)?s?|hours?)\b/i);
    return { due: fmt(day(Math.floor(total / 1440)), Math.floor(total / 60) % 24, total % 60), rest };
  }

  let offset = null, defH = 9;
  if (/\btomorrow\b/.test(t)) { offset = 1; cut(/\btomorrow\b/i); }
  else if (/\btonight\b/.test(t)) { offset = 0; defH = 20; cut(/\btonight\b/i); }
  else if (/\bthis (morning|afternoon|evening)\b/.test(t)) { offset = 0; defH = { morning: 9, afternoon: 14, evening: 18 }[t.match(/\bthis (morning|afternoon|evening)\b/)[1]]; cut(/\bthis (morning|afternoon|evening)\b/i); }
  else if (/\btoday\b/.test(t)) { offset = 0; cut(/\btoday\b/i); }
  else {
    const names = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
    const wd = t.match(/\b(?:on |next |this )?(sun|mon|tue|wed|thu|fri|sat)[a-z]*day\b/);
    if (wd) {
      const cur = names.indexOf(p.weekday.toLowerCase().slice(0, 3));
      offset = ((names.indexOf(wd[1]) - cur + 7) % 7) || 7;
      cut(/\b(?:on |next |this )?(sun|mon|tue|wed|thu|fri|sat)[a-z]*day\b/i);
    }
  }

  const tm = t.match(/\bat (\d{1,2})(?:[:.](\d{2}))?\s*(am|pm|a\.m\.|p\.m\.)?/) || t.match(/\b(\d{1,2})(?:[:.](\d{2}))?\s*(am|pm)\b/);
  let h = null, m = 0;
  if (tm) {
    h = Number(tm[1]); m = Number(tm[2] || 0);
    const ap = (tm[3] || "").replace(/\./g, "");
    if (ap === "pm" && h < 12) h += 12;
    else if (ap === "am" && h === 12) h = 0;
    else if (!ap && h >= 1 && h <= 7) h += 12; // "at 3" in business talk means 3pm
    if (h > 23 || m > 59) h = null;
    else cut(/\bat \d{1,2}(?:[:.]\d{2})?\s*(?:am|pm|a\.m\.|p\.m\.)?|\b\d{1,2}(?:[:.]\d{2})?\s*(?:am|pm)\b/i);
  }
  if (offset === null && h === null) return { due: "", rest: String(text || "") };
  if (h === null) h = defH;
  if (offset === null) offset = h * 60 + m > nowH * 60 + nowM ? 0 : 1;
  return { due: fmt(day(offset), h, m), rest };
}

function ruleBasedCommand(text) {
  const t = text.toLowerCase();
  const to = text.match(/\bto\s+(.+?)(?:\s+on\s+whatsapp|\s+by\s+email|$)/i);
  const base = {
    action: "unknown", contact_query: to ? to[1].trim() : "", channel: /email/.test(t) ? "email" : "any",
    message_text: "", document: { type: "none", which: "none", invoice_numbers: [] },
    reminder_text: "", reminder_due_local: "", todo_text: "", todo_due_local: "", period_days: 0, reply_to_boss: "",
  };
  const weeks = t.match(/(\d+)\s*week/); const days = t.match(/(\d+)\s*day/);
  const period = weeks ? Number(weeks[1]) * 7 : days ? Number(days[1]) : 0;
  if (/remind/.test(t)) {
    const when = ruleTime(text);
    const what = when.rest.replace(/^.*?remind me (to |about )?/i, "").trim() || text;
    return { ...base, action: "create_reminder", contact_query: "", reminder_text: what, reminder_due_local: when.due,
      reply_to_boss: when.due ? `I'll remind you to ${what}.` : "When should I remind you? Say a time like 'tomorrow at 3'." };
  }
  if (/insurance/.test(t)) return { ...base, contact_query: "", action: "insurance_check", period_days: period, reply_to_boss: "Checking email for insurance." };
  if (/(sent|send).*(statement|overdue|payment)|(statement|overdue).*(sent|last)/.test(t) && /(last|past|week|month|who)/.test(t)) return { ...base, contact_query: "", action: "sent_report", period_days: period || 28, reply_to_boss: "Finding who we chased for payment." };
  if (/owe|pending payment|overdue|debtor/.test(t) && !/send/.test(t)) return { ...base, contact_query: "", action: "list_debtors", reply_to_boss: "Here are the customers who owe money." };
  if (/whatsapp/.test(t) && /(pending|request|group|check)/.test(t)) return { ...base, contact_query: "", action: "whatsapp_pending", reply_to_boss: "Checking WhatsApp." };
  if (/(new )?emails?|inbox/.test(t) && /(any|check|what|new)/.test(t) && !/send/.test(t)) return { ...base, contact_query: "", action: "email_summary", reply_to_boss: "Checking email." };
  if (/^\s*(add|new) (a )?task|put .* on my list/.test(t)) {
    const when = ruleTime(text);
    return { ...base, contact_query: "", action: "add_todo", todo_text: when.rest.replace(/^\s*(add|new) (a )?task:?\s*/i, "").trim() || text, todo_due_local: when.due, reply_to_boss: "Added to your tasks." };
  }
  if (/my (list|tasks)|to-?do/.test(t)) return { ...base, contact_query: "", action: "list_todos", reply_to_boss: "Here is your list." };
  if (/who.*call|call customer|calls? today/.test(t)) return { ...base, contact_query: "", action: "todays_calls", reply_to_boss: "Here is today's call list." };
  const callM = text.match(/^\s*(?:please\s+)?call\s+(.+)$/i);
  if (callM) return { ...base, action: "call_customer", contact_query: callM[1].trim(), reply_to_boss: `Calling ${callM[1].trim()}.` };
  if (/statement/.test(t) && /(pay|payment|due|owe)/.test(t)) return { ...base, action: "send_payment_request", document: { type: "statement", which: "unpaid", invoice_numbers: [] }, reply_to_boss: "Statement with a payment reminder, ready to send." };
  if (/statement/.test(t)) return { ...base, action: "send_document", document: { type: "statement", which: "unpaid", invoice_numbers: [] }, reply_to_boss: "Sending the statement." };
  if (/invoice/.test(t)) return { ...base, action: "send_document", document: { type: "invoice", which: "latest", invoice_numbers: [] }, reply_to_boss: "Sending the latest invoice." };
  if (/order link/.test(t)) {
    const link = (getSetting("business_profile", {}) || {}).orderLink || "[order link]";
    return { ...base, action: "send_order_link", message_text: `Hi, here is our order link: ${link}`, reply_to_boss: "Sending the order link." };
  }
  return { ...base, reply_to_boss: "Sorry, I didn't understand. Try: 'send last invoice to Tulu bhai'." };
}

// ---------- 2b. Find insurance items in recent emails ----------

const insuranceSchema = {
  type: "object", additionalProperties: false, required: ["items"],
  properties: {
    items: {
      type: "array",
      items: {
        type: "object", additionalProperties: false,
        required: ["email_index", "insurer", "what", "due_date", "amount", "status"],
        properties: {
          email_index: { type: "integer" },
          insurer: { type: "string" },
          what: { type: "string", description: "e.g. Van insurance renewal, Public liability payment" },
          due_date: { type: "string", description: "YYYY-MM-DD or empty" },
          amount: { type: "string", description: "As written, e.g. €1,240.00, or empty" },
          status: { type: "string", enum: ["action_needed", "info_only"] },
        },
      },
    },
  },
};

export async function findInsuranceItems(emails) {
  if (!emails.length) return { items: [] };
  if (!aiEnabled()) {
    return { items: emails.map((e, i) => ({ email_index: i, insurer: e.from, what: e.subject, due_date: "", amount: "", status: "action_needed" })) };
  }
  const system = `You read a business owner's recent emails and list anything about insurance that may need action: renewals, premiums or instalments due, missing documents, policy changes, claims needing a reply. Skip marketing and newsletters. Never invent dates or amounts; leave them empty if not in the email.`;
  const user = emails.map((e, i) => `[${i}] From: ${e.from}\nDate: ${e.date}\nSubject: ${e.subject}\n${e.snippet.slice(0, 1200)}`).join("\n\n---\n\n");
  return structuredCall({ purpose: "insurance", system, user, schema: insuranceSchema });
}

// ---------- 3. Re-draft a reply with the boss's instructions ----------

const redraftSchema = { type: "object", additionalProperties: false, required: ["draft_reply"], properties: { draft_reply: { type: "string" } } };

export async function redraft({ original, currentDraft, instruction }) {
  if (!aiEnabled()) return { draft_reply: currentDraft };
  const system = `You rewrite a reply draft for a business owner following their instruction. Keep facts unchanged unless told. Never invent prices or amounts.\n${businessContext()}`;
  const user = `Original message:\n"""\n${(original || "").slice(0, 8000)}\n"""\n\nCurrent draft:\n"""\n${currentDraft}\n"""\n\nInstruction: ${instruction}`;
  return structuredCall({ purpose: "redraft", system, user, schema: redraftSchema });
}

export function usageSummary() {
  const month = db.prepare("SELECT COALESCE(SUM(cost_usd),0) cost, COUNT(*) n FROM ai_usage WHERE ts >= date('now','start of month')").get();
  const today = db.prepare("SELECT COALESCE(SUM(cost_usd),0) cost, COUNT(*) n FROM ai_usage WHERE ts >= date('now')").get();
  return { month, today, model: currentModel(), models: MODELS, enabled: aiEnabled() };
}
