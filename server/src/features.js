// Features for the native app's tiles: to-dos, delivery routes and calls, payments owed,
// "who did we chase" report, insurance check, and the Home counts.
import { db, getSetting, parseJSON, log } from "./db.js";
import { config } from "./config.js";
import * as sage from "./connectors/sage.js";
import { searchMailbox } from "./connectors/imap.js";
import * as ai from "./ai.js";
import { matchContacts } from "./contacts.js";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";

// ---------- time helpers (boss's time zone) ----------
const TZ = () => config.timezone;
export function localParts(date = new Date()) {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {
    timeZone: TZ(), year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit", weekday: "short", hourCycle: "h23",
  }).formatToParts(date).map((x) => [x.type, x.value]));
  const weekday = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 }[p.weekday];
  return { date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}`, weekday };
}
// "2026-12-21T15:30" in the boss's zone -> Date (UTC)
export function localToUtc(local) {
  const m = String(local).match(/^(\d{4})-(\d{2})-(\d{2})(?:[T ](\d{2}):(\d{2}))?/);
  if (!m) throw new Error("Couldn't read that date.");
  const [, y, mo, d, h = "09", mi = "00"] = m;
  const guess = Date.UTC(+y, +mo - 1, +d, +h, +mi);
  const offsetAt = (ts) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: TZ(), hourCycle: "h23", year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "numeric", second: "numeric" })
      .formatToParts(new Date(ts)).map((x) => [x.type, x.value]));
    return Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - ts;
  };
  return new Date(guess - offsetAt(guess - offsetAt(guess)));
}
const startOfLocalDayUtc = (date = new Date()) => localToUtc(`${localParts(date).date}T00:00`);
const sqlTs = (d) => d.toISOString().replace("T", " ").slice(0, 19); // matches datetime('now') format

function mailAccount() {
  return db.prepare("SELECT * FROM accounts WHERE type='imap' AND status='connected' ORDER BY id LIMIT 1").get() || null;
}

// ---------- to-dos ----------
export function listTodos(filter = "today") {
  if (filter === "done") return db.prepare("SELECT * FROM todos WHERE status='done' ORDER BY done_at DESC LIMIT 100").all();
  const rows = db.prepare("SELECT * FROM todos WHERE status='open' ORDER BY (due_at IS NULL), due_at, id").all();
  if (filter === "all") return rows;
  const endToday = new Date(startOfLocalDayUtc().getTime() + 86400000);
  const end = filter === "week" ? new Date(endToday.getTime() + 6 * 86400000) : endToday;
  return rows.filter((t) => !t.due_at || new Date(t.due_at) < end);
}
export function addTodo({ text, dueLocal, customer = null, priority = "normal", source = "manual" }) {
  const t = String(text || "").trim();
  if (!t) throw new Error("Write what needs doing.");
  const due = dueLocal ? localToUtc(dueLocal).toISOString() : null;
  const r = db.prepare("INSERT INTO todos(text,due_at,customer,priority,source) VALUES(?,?,?,?,?)")
    .run(t, due, customer, priority === "urgent" ? "urgent" : "normal", source);
  return db.prepare("SELECT * FROM todos WHERE id=?").get(Number(r.lastInsertRowid));
}
export function updateTodo(id, body) {
  const t = db.prepare("SELECT * FROM todos WHERE id=?").get(id);
  if (!t) throw new Error("Task not found.");
  if (body.status === "done") db.prepare("UPDATE todos SET status='done', done_at=datetime('now') WHERE id=?").run(id);
  if (body.status === "open") db.prepare("UPDATE todos SET status='open', done_at=NULL WHERE id=?").run(id);
  if (body.text != null) db.prepare("UPDATE todos SET text=? WHERE id=?").run(String(body.text).trim() || t.text, id);
  if (body.priority) db.prepare("UPDATE todos SET priority=? WHERE id=?").run(body.priority === "urgent" ? "urgent" : "normal", id);
  if (body.dueLocal !== undefined) db.prepare("UPDATE todos SET due_at=? WHERE id=?").run(body.dueLocal ? localToUtc(body.dueLocal).toISOString() : null, id);
  if (body.snoozeMinutes) {
    const base = t.due_at && new Date(t.due_at) > new Date() ? new Date(t.due_at) : new Date();
    db.prepare("UPDATE todos SET due_at=? WHERE id=?").run(new Date(base.getTime() + Number(body.snoozeMinutes) * 60000).toISOString(), id);
  }
  return db.prepare("SELECT * FROM todos WHERE id=?").get(id);
}

// ---------- routes and calls ----------
// Routes come from the sales dashboard's own database on the same PC (read-only).
// If it isn't there (e.g. testing elsewhere), routes typed into the app are used instead.

export function dashboardDbPath() {
  return getSetting("dashboard_db") || process.env.DASHBOARD_DB || "C:\\BDSeaFood\\data\\bdseafood.db";
}
let dashDb = null, dashDbPath = null;
function dashboardDb() {
  const p = dashboardDbPath();
  if (!p || !fs.existsSync(p)) return null;
  if (dashDb && dashDbPath === p) return dashDb;
  dashDb = new DatabaseSync(p, { readOnly: true });
  dashDbPath = p;
  return dashDb;
}
function cols(d, table) { return new Set(d.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name)); }

function dashboardRoutes(d) {
  const rc = cols(d, "planning_routes");
  const routes = d.prepare(`SELECT id, name, weekday${rc.has("active") ? ", active" : ""} FROM planning_routes`).all()
    .filter((r) => !rc.has("active") || r.active == null || Number(r.active) !== 0);
  const cc = cols(d, "customers");
  const phoneCol = ["phone", "mobile", "telephone"].find((c) => cc.has(c));
  const refCol = ["sage_account_ref", "account_ref"].find((c) => cc.has(c));
  const custByRef = new Map();
  if (refCol) for (const c of d.prepare(`SELECT ${refCol} AS ref, name${phoneCol ? `, ${phoneCol} AS phone` : ""} FROM customers`).all()) custByRef.set(String(c.ref).toUpperCase(), c);
  const dc = cols(d, "planning_customer_day_routes");
  const stops = d.prepare(`SELECT account_ref, weekday, route_id${dc.has("stop") ? ", stop" : ""} FROM planning_customer_day_routes`).all();
  return routes.map((r) => {
    const members = stops.filter((x) => x.route_id === r.id)
      .sort((a, b) => (a.stop ?? 999) - (b.stop ?? 999))
      .map((x, i) => {
        const c = custByRef.get(String(x.account_ref).toUpperCase()) || {};
        return { key: `a:${x.account_ref}`, name: c.name || x.account_ref, phone: c.phone || null, sage_ref: x.account_ref, position: i, weekday: Number(x.weekday) + 1 };
      });
    // dashboard weekday: 0 = Monday
    const weekdays = [...new Set(members.map((m) => m.weekday))];
    const wd = r.weekday != null ? Number(r.weekday) + 1 : weekdays[0] || 0;
    return { id: `d${r.id}`, name: r.name, weekday: wd, source: "dashboard", customers: members.filter((m) => m.weekday === wd || r.weekday == null) };
  }).filter((r) => r.weekday >= 1 && r.weekday <= 7).sort((a, b) => a.weekday - b.weekday || a.name.localeCompare(b.name));
}

export function listRoutes() {
  let d = null;
  try { d = dashboardDb(); } catch (e) { log(`Dashboard database: ${e.message}`); }
  if (d) {
    try { return dashboardRoutes(d); } catch (e) { log(`Dashboard routes: ${e.message}`); }
  }
  const routes = db.prepare("SELECT * FROM routes ORDER BY weekday, position, id").all();
  const cust = db.prepare("SELECT * FROM route_customers WHERE route_id=? ORDER BY position, id");
  return routes.map((r) => ({ ...r, source: "app", customers: cust.all(r.id).map((c) => ({ ...c, key: `r:${c.id}` })) }));
}
// Replace the app's own routes (only used when the dashboard database isn't available).
export function saveRoutes(list) {
  if (!Array.isArray(list)) throw new Error("Expected a list of routes.");
  db.exec("BEGIN");
  try {
    db.exec("DELETE FROM route_customers; DELETE FROM routes;");
    const ins = db.prepare("INSERT INTO routes(name,weekday,position) VALUES(?,?,?)");
    const insC = db.prepare("INSERT INTO route_customers(route_id,name,phone,sage_ref,contact_id,position) VALUES(?,?,?,?,?,?)");
    list.forEach((r, i) => {
      const wd = Number(r.weekday);
      if (!r.name || !(wd >= 1 && wd <= 7)) throw new Error("Each route needs a name and a day.");
      const id = Number(ins.run(String(r.name).trim(), wd, i).lastInsertRowid);
      (r.customers || []).forEach((c, j) => {
        if (!c.name) return;
        insC.run(id, String(c.name).trim(), c.phone || null, c.sage_ref || null, c.contact_id || null, j);
      });
    });
    db.exec("COMMIT");
  } catch (e) { db.exec("ROLLBACK"); throw e; }
  return listRoutes();
}

const NO_ANSWER_RETRY_MIN = 60;
// Today's call list. A customer "blinks" when they still need a call now.
export function callsForDay(dateLocal = localParts().date) {
  const weekday = localParts(localToUtc(`${dateLocal}T12:00`)).weekday;
  const dayStart = localToUtc(`${dateLocal}T00:00`);
  const dayEnd = new Date(dayStart.getTime() + 86400000);
  const now = new Date();
  const lastOutcome = db.prepare("SELECT * FROM call_log WHERE customer_key=? AND ts>=? AND ts<? ORDER BY id DESC LIMIT 1");
  const routes = listRoutes().filter((r) => r.weekday === weekday).map((r) => {
    const customers = r.customers.map((c) => {
      const last = lastOutcome.get(c.key, sqlTs(dayStart), sqlTs(dayEnd)) || null;
      let state = "to_call";
      if (last) {
        if (["ordered", "no_order", "called"].includes(last.outcome)) state = "done";
        else if (last.outcome === "no_answer") state = now - new Date(last.ts.replace(" ", "T") + "Z") >= NO_ANSWER_RETRY_MIN * 60000 ? "to_call" : "waiting";
        else if (last.outcome === "call_back") state = "waiting";
      }
      return { ...c, last, state, blink: state === "to_call" };
    });
    return { ...r, customers, done: customers.filter((c) => c.state === "done").length };
  });
  const all = routes.flatMap((r) => r.customers);
  return { date: dateLocal, weekday, routes, toCall: all.filter((c) => c.blink).length, done: all.filter((c) => c.state === "done").length, total: all.length };
}
function customerByKey(key) {
  for (const r of listRoutes()) { const c = r.customers.find((x) => x.key === key); if (c) return c; }
  return null;
}
export function logCall(key, { outcome, note = "", callbackLocal = "" }) {
  const c = customerByKey(String(key));
  if (!c) throw new Error("Customer not found on any route.");
  if (!["called", "no_answer", "ordered", "no_order", "call_back"].includes(outcome)) throw new Error("Unknown call result.");
  db.prepare("INSERT INTO call_log(customer_key,outcome,note) VALUES(?,?,?)").run(c.key, outcome, note || null);
  let reminder = null;
  if (outcome === "call_back") {
    const due = callbackLocal ? localToUtc(callbackLocal) : new Date(Date.now() + 2 * 3600000);
    const r = db.prepare("INSERT INTO reminders(text,due_at) VALUES(?,?)").run(`Call back ${c.name}`, due.toISOString());
    reminder = { id: Number(r.lastInsertRowid), due_at: due.toISOString() };
  }
  log(`Call ${c.name}: ${outcome}`);
  return { ok: true, reminder };
}

// People the boss can call by name: route customers and saved contacts with a phone.
export function findPhone(query) {
  const fromContacts = matchContacts(query, { channel: "any" }).filter((c) => c.whatsapp)
    .map((c) => ({ name: c.name, phone: "+" + String(c.whatsapp).replace(/\D/g, ""), source: "contact", score: c.score }));
  const q = String(query || "").toLowerCase().replace(/\b(bhai|apa|da|vai)\b/g, "").replace(/\s+/g, " ").trim();
  const fromRoutes = q ? listRoutes().flatMap((r) => r.customers).filter((c) => c.phone && String(c.name).toLowerCase().includes(q))
    .map((c) => ({ name: c.name, phone: c.phone, source: "route", score: 0.8 })) : [];
  const seen = new Set();
  return [...fromContacts, ...fromRoutes].filter((c) => { const k = c.phone.replace(/\D/g, ""); if (seen.has(k)) return false; seen.add(k); return true; }).slice(0, 5);
}

// ---------- payments owed ----------
export async function debtors() {
  const list = await sage.listDebtors();
  const lastSent = db.prepare("SELECT ts FROM sent_log WHERE kind IN ('statement','payment_request') AND (sage_ref=? OR lower(contact_name)=lower(?)) ORDER BY id DESC LIMIT 1");
  const items = list.map((d) => ({ ...d, lastChased: lastSent.get(d.ref, d.name)?.ts || null }));
  return {
    items,
    total: items.reduce((s, d) => s + d.balance, 0),
    count: items.length,
    oldestDays: items.reduce((m, d) => Math.max(m, d.oldestDays || 0), 0),
  };
}
export function paymentMessage(name, balance) {
  const first = String(name || "").split(" ")[0] || "there";
  const amt = balance ? `€${Number(balance).toLocaleString("en-IE", { minimumFractionDigits: 2, maximumFractionDigits: 2 })} is now due. ` : "";
  return `Hi ${first}, please find your statement attached. ${amt}Please arrange payment at your earliest convenience. Thank you!`;
}
// Saved contact for a Sage customer, created from Sage details if missing.
export function contactForDebtor(d) {
  let c = d.ref ? db.prepare("SELECT * FROM contacts WHERE lower(sage_ref)=lower(?)").get(d.ref) : null;
  if (!c) {
    const wa = String(d.phone || "").replace(/\D/g, "").replace(/^0/, "353");
    const r = db.prepare("INSERT INTO contacts(name,whatsapp,email,sage_ref) VALUES(?,?,?,?)").run(d.name || d.ref, wa || null, d.email || null, d.ref || null);
    c = db.prepare("SELECT * FROM contacts WHERE id=?").get(Number(r.lastInsertRowid));
  }
  return c;
}

// ---------- "who did we chase" report ----------
const CHASE_WORDS = ["statement", "overdue", "outstanding", "payment due", "remittance", "balance due"];
export async function sentReport(days = 28) {
  const since = new Date(Date.now() - days * 86400000);
  const rows = db.prepare("SELECT * FROM sent_log WHERE ts>=? AND kind IN ('statement','payment_request') ORDER BY ts DESC").all(sqlTs(since))
    .map((r) => ({ date: r.ts.replace(" ", "T") + "Z", customer: r.contact_name, address: r.address, channel: r.channel, kind: r.kind, amount: r.amount, source: "app" }));
  let emailError = null;
  const acc = mailAccount();
  if (acc) {
    try {
      const mails = await searchMailbox(acc, { box: "sent", sinceDays: days, words: CHASE_WORDS });
      for (const m of mails) {
        if (rows.some((r) => r.address && m.toAddr && r.address.toLowerCase() === m.toAddr.toLowerCase() && Math.abs(Date.parse(r.date) - Date.parse(m.date)) < 10 * 60000)) continue;
        const kind = /overdue|payment|outstanding|due/i.test(m.subject + " " + m.snippet) ? "payment_request" : "statement";
        const amount = (m.snippet.match(/€\s?([\d,]+(?:\.\d{2})?)/) || [])[1];
        rows.push({ date: m.date, customer: m.to, address: m.toAddr, channel: "email", kind, amount: amount ? Number(amount.replace(/,/g, "")) : null, subject: m.subject, source: "sent folder" });
      }
    } catch (e) { emailError = `Couldn't search the Sent folder: ${e.message}`; }
  } else emailError = "No mailbox connected, so only messages sent from this app are listed.";
  rows.sort((a, b) => b.date.localeCompare(a.date));
  const byCustomer = new Map();
  for (const r of rows) {
    const k = (r.address || r.customer || "").toLowerCase();
    const g = byCustomer.get(k) || { customer: r.customer, address: r.address, count: 0, last: r.date, channels: new Set(), kinds: new Set() };
    g.count++; g.channels.add(r.channel); g.kinds.add(r.kind);
    byCustomer.set(k, g);
  }
  return {
    days, items: rows, emailError,
    customers: [...byCustomer.values()].map((g) => ({ ...g, channels: [...g.channels], kinds: [...g.kinds] })),
  };
}

// ---------- insurance check (email only, last 15 days by default) ----------
const INSURANCE_WORDS = ["insurance", "insurer", "policy", "premium", "renewal", "underwriter"];
export async function insuranceCheck(days = 15) {
  const acc = mailAccount();
  if (!acc) throw new Error("Connect the mailbox first (Settings > Email).");
  const mails = await searchMailbox(acc, { box: "inbox", sinceDays: days, words: INSURANCE_WORDS, limit: 60 });
  const { items } = await ai.findInsuranceItems(mails);
  return {
    days, scanned: mails.length,
    items: items.filter((i) => mails[i.email_index]).map((i) => ({ ...i, email: { from: mails[i.email_index].from, subject: mails[i.email_index].subject, date: mails[i.email_index].date } })),
  };
}

// ---------- counts for the Home tiles ----------
export function homeCounts() {
  const pending = db.prepare("SELECT t.payload, m.channel FROM tasks t LEFT JOIN messages m ON m.id=t.message_id WHERE t.status IN ('pending','failed')").all();
  let whatsapp = 0, email = 0;
  for (const t of pending) {
    const ch = t.channel || parseJSON(t.payload, {}).channel;
    if (ch === "whatsapp") whatsapp++; else if (ch) email++;
  }
  const dayEnd = new Date(startOfLocalDayUtc().getTime() + 86400000).toISOString();
  const reminders = db.prepare("SELECT COUNT(*) n FROM reminders WHERE status IN ('scheduled','fired') AND due_at < ?").get(dayEnd).n;
  const todos = listTodos("today").length;
  let calls = 0;
  try { calls = callsForDay().toCall; } catch { /* no routes yet */ }
  return { whatsapp, email, reminders, todos, calls, profileName: (getSetting("business_profile", {}) || {}).ownerName || "Boss" };
}
