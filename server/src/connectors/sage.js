// Sage connection through the office sales dashboard ("BD Sea Food Sales Intelligence",
// http://192.168.1.50:8000), which already reads Sage 50 through its bridge and makes
// invoice and statement PDFs. The assistant logs in to it like a person would (a
// dedicated user), or uses an X-API-Key. URLs are editable in Settings > Sage.
//
// What the assistant needs from the bridge:
//   findCustomers(query)          -> [{ ref, name, email, phone }]
//   listInvoices(customerRef)     -> [{ number, date, total, outstanding, ref }]
//   invoicePdf(invoiceNumber)     -> PDF bytes   (if the bridge has no PDF, we build one from invoice JSON)
//   statementPdf(customerRef)     -> PDF bytes   (if missing, built from the customer's unpaid invoices)
import fs from "node:fs";
import path from "node:path";
import PDFDocument from "pdfkit";
import { config } from "../config.js";
import { db, getSetting } from "../db.js";

export const DEFAULT_SAGE_PATHS = {
  login: "/login",
  customers: "/invoices/customers?q={query}",
  invoices: "/invoices/data?q={ref}&by=created&start={start}&end={end}",
  invoice: "",
  invoicePdf: "/invoices/{number}/whatsapp/pdf",
  statementPdf: "/statements/{ref}/pdf?download=1",
  debtors: "/exports/customers.csv", // one row per customer with overdue amount, oldest overdue days, phone
};

function settings() {
  const s = getSetting("sage", {}) || {};
  return {
    url: (s.url || config.sageBridge.url || "").replace(/\/$/, ""),
    apiKey: s.apiKey || config.sageBridge.apiKey,
    username: s.username || process.env.SAGE_DASH_USER || "",
    password: s.password || process.env.SAGE_DASH_PASSWORD || "",
    paths: { ...DEFAULT_SAGE_PATHS, ...(s.paths || {}) },
  };
}
export function sageConfigured() { return !!settings().url; }

function fill(tpl, vars) {
  return tpl.replace(/\{(\w+)\}/g, (_, k) => encodeURIComponent(vars[k] ?? ""));
}

let cookie = "";
async function login(s) {
  if (!s.username) return false;
  const res = await fetch(s.url + s.paths.login, {
    method: "POST", redirect: "manual",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ username: s.username, password: s.password }),
    signal: AbortSignal.timeout(15000),
  });
  const set = res.headers.getSetCookie?.() || [];
  if (!set.length) throw new Error("Couldn't log in to the sales dashboard. Check the assistant's username and password in Settings > Sage.");
  cookie = set.map((c) => c.split(";")[0]).join("; ");
  return true;
}

function vars(extra) {
  const end = new Date(), start = new Date(Date.now() - 365 * 86400000);
  return { start: start.toISOString().slice(0, 10), end: end.toISOString().slice(0, 10), ...extra };
}

async function call(pathKey, v, { binary = false, text = false, retried = false } = {}) {
  const s = settings();
  if (!s.url) throw new Error("Sage dashboard address is not set (Settings > Sage).");
  const tpl = s.paths[pathKey];
  if (!tpl) return null;
  if (!cookie && s.username) await login(s);
  const headers = { Accept: binary ? "application/pdf" : "application/json" };
  if (s.apiKey) { headers["X-API-Key"] = s.apiKey; headers.Authorization = `Bearer ${s.apiKey}`; }
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(s.url + fill(tpl, vars(v)), { headers, redirect: "manual", signal: AbortSignal.timeout(30000) });
  const loc = res.headers.get("location") || "";
  if ((res.status === 303 || res.status === 302 || res.status === 401) && !retried && s.username) {
    cookie = ""; await login(s); return call(pathKey, v, { binary, text, retried: true });
  }
  if (res.status >= 300 && res.status < 400 && loc.includes("login")) throw new Error("The sales dashboard wants a login. Add the assistant's username and password in Settings > Sage.");
  if (res.status === 403) throw new Error("The sales dashboard refused access (this page may only work on the dashboard PC itself).");
  if (res.status === 404) return null;
  if (!res.ok) throw new Error(`Sales dashboard ${pathKey} failed: HTTP ${res.status}`);
  if (binary) {
    const buf = Buffer.from(await res.arrayBuffer());
    return buf.subarray(0, 4).toString() === "%PDF" ? buf : null;
  }
  const type = res.headers.get("content-type") || "";
  if (text) {
    if (type.includes("html")) throw new Error(`Sales dashboard ${pathKey} returned a web page instead of data.`);
    return res.text();
  }
  if (!type.includes("json")) throw new Error(`Sales dashboard ${pathKey} returned a web page instead of data. The address in Settings > Sage may need adjusting.`);
  return res.json();
}

// Bridges return different shapes; pick out the fields we need.
const pick = (o, ...keys) => { for (const k of keys) if (o?.[k] != null && o[k] !== "") return o[k]; return undefined; };
const asList = (d) => (Array.isArray(d) ? d : d?.items || d?.rows || d?.data || d?.results || d?.customers || d?.invoices || d?.orders || []);

function normCustomer(c) {
  return {
    ref: String(pick(c, "account_ref", "accountRef", "account_code", "acc", "ref", "account", "code", "id") ?? ""),
    name: pick(c, "name", "company", "company_name", "customer_name", "displayed_as", "label") || "",
    email: pick(c, "email", "email_address") || "",
    phone: pick(c, "phone", "mobile", "telephone") || "",
  };
}
function normInvoice(i) {
  return {
    number: String(pick(i, "so", "so_number", "order_number", "number", "invoice_number", "invoiceNumber", "invoice_no", "id") ?? ""),
    date: pick(i, "date", "invoice_date", "invoiceDate", "order_date", "created", "created_at") || "",
    dueDate: pick(i, "due_date", "dueDate") || "",
    total: Number(pick(i, "total", "total_amount", "gross", "gross_amount", "value", "amount") ?? 0),
    outstanding: Number(pick(i, "outstanding", "outstanding_amount", "balance", "amount_due") ?? 0),
    customerRef: String(pick(i, "customer_ref", "account_ref", "account", "acc", "customerRef") ?? ""),
    customerName: pick(i, "customer_name", "customerName", "customer", "name") || "",
    lines: (pick(i, "lines", "items", "line_items") || []).map((l) => ({
      description: pick(l, "description", "name", "product") || "",
      qty: Number(pick(l, "qty", "quantity") ?? 1),
      price: Number(pick(l, "price", "unit_price", "unitPrice") ?? 0),
      total: Number(pick(l, "total", "net", "amount") ?? 0),
    })),
  };
}

function normDebtor(d) {
  const c = normCustomer(d);
  const balance = Number(pick(d, "balance", "outstanding", "total_outstanding", "amount_due", "due", "owed") ?? 0);
  let days = Number(pick(d, "oldest_days", "days_overdue", "overdue_days", "age_days", "days") ?? NaN);
  const oldest = pick(d, "oldest_invoice_date", "oldest_date", "oldest");
  if (!Number.isFinite(days) && oldest) days = Math.max(0, Math.round((Date.now() - Date.parse(oldest)) / 86400000));
  return {
    ...c, balance,
    oldestDays: Number.isFinite(days) ? days : null,
    lastPayment: pick(d, "last_payment_date", "last_payment", "lastPayment") || "",
    openInvoices: Number(pick(d, "open_invoices", "invoice_count", "count") ?? 0) || null,
  };
}

// Customers who owe money, biggest first.
export function parseCsv(textIn) {
  const rows = []; let row = [], cell = "", q = false;
  const t = String(textIn || "").replace(/^\uFEFF/, "");
  for (let i = 0; i < t.length; i++) {
    const ch = t[i];
    if (q) {
      if (ch === '"') { if (t[i + 1] === '"') { cell += '"'; i++; } else q = false; }
      else cell += ch;
    } else if (ch === '"') q = true;
    else if (ch === ",") { row.push(cell); cell = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && t[i + 1] === "\n") i++;
      row.push(cell); cell = "";
      if (row.length > 1 || row[0] !== "") rows.push(row);
      row = [];
    } else cell += ch;
  }
  if (cell !== "" || row.length) { row.push(cell); rows.push(row); }
  if (!rows.length) return [];
  const head = rows[0].map((h) => h.trim().toLowerCase());
  return rows.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? "").trim()])));
}
const num = (v) => { const n = Number(String(v ?? "").replace(/[€,\s]/g, "")); return Number.isFinite(n) ? n : 0; };

export async function listDebtors() {
  const s = settings();
  if (!s.paths.debtors) throw new Error("The debtors list isn't connected yet. It will be set up from the sales dashboard.");
  let raw;
  if (/\.csv(\?|$)/i.test(s.paths.debtors)) {
    raw = parseCsv(await call("debtors", {}, { text: true })).map((r) => ({
      ...r, account_ref: r.sage_account_ref || r.account_ref, balance: num(r.overdue), oldest_days: r.oldest_overdue_days === "" ? null : num(r.oldest_overdue_days),
    }));
  } else raw = asList(await call("debtors", {}));
  return raw.map(normDebtor).filter((d) => d.balance > 0.005)
    .sort((a, b) => (b.oldestDays ?? 0) - (a.oldestDays ?? 0) || b.balance - a.balance);
}

export async function findCustomers(query) {
  return asList(await call("customers", { query })).map(normCustomer);
}
export async function listInvoices(ref) {
  let list = asList(await call("invoices", { ref })).map(normInvoice);
  // The list endpoint searches broadly; keep only this customer's documents when we can tell.
  const own = list.filter((i) => i.customerRef && i.customerRef.toLowerCase() === String(ref).toLowerCase());
  if (own.length) list = own;
  return list.sort((a, b) => String(b.date).localeCompare(String(a.date)));
}

function saveFile(name, buf, source) {
  const dir = path.join(config.dataDir, "files");
  const safe = name.replace(/[^\w.\- ]+/g, "_");
  const p = path.join(dir, `${Date.now()}-${safe}`);
  fs.writeFileSync(p, buf);
  const r = db.prepare("INSERT INTO files(name,mime,path,source) VALUES(?,?,?,?)").run(safe, "application/pdf", p, source);
  return { id: Number(r.lastInsertRowid), name: safe };
}

function pdfFromDoc(build) {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 50 });
    const chunks = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    build(doc);
    doc.end();
  });
}
const eur = (n) => `€${Number(n || 0).toFixed(2)}`;
const bizName = () => (getSetting("business_profile", {}) || {}).name || "BD Trading";

async function buildInvoicePdf(inv) {
  return pdfFromDoc((doc) => {
    doc.fontSize(20).text(bizName()).moveDown(0.5);
    doc.fontSize(14).text(`Invoice ${inv.number}`);
    doc.fontSize(10).text(`Date: ${inv.date}`).text(`Customer: ${inv.customerName || inv.customerRef}`).moveDown();
    for (const l of inv.lines) doc.text(`${l.qty} x ${l.description}  @ ${eur(l.price)}  = ${eur(l.total || l.qty * l.price)}`);
    doc.moveDown().fontSize(12).text(`Total: ${eur(inv.total)}`);
    if (inv.outstanding) doc.text(`Outstanding: ${eur(inv.outstanding)}`);
  });
}
async function buildStatementPdf(customer, invoices) {
  const unpaid = invoices.filter((i) => i.outstanding > 0);
  const total = unpaid.reduce((s, i) => s + i.outstanding, 0);
  return pdfFromDoc((doc) => {
    doc.fontSize(20).text(bizName()).moveDown(0.5);
    doc.fontSize(14).text("Statement of account");
    doc.fontSize(10).text(`Customer: ${customer.name || customer.ref}`).text(`Date: ${new Date().toLocaleDateString("en-IE")}`).moveDown();
    doc.text("Invoice      Date          Total        Outstanding");
    for (const i of unpaid) doc.text(`${i.number.padEnd(12)} ${String(i.date).slice(0, 10).padEnd(13)} ${eur(i.total).padEnd(12)} ${eur(i.outstanding)}`);
    doc.moveDown().fontSize(12).text(`Balance due: ${eur(total)}`);
  });
}

// Main entry: get the PDF(s) a customer asked for. Returns [{fileId, name, label}].
export async function fetchDocuments({ customer, type, which, invoiceNumbers = [] }) {
  if (type === "statement") {
    let pdf = await call("statementPdf", { ref: customer.ref }, { binary: true });
    if (!pdf) pdf = await buildStatementPdf(customer, await listInvoices(customer.ref));
    const f = saveFile(`Statement ${customer.name || customer.ref}.pdf`, pdf, "sage");
    return [{ fileId: f.id, name: f.name, label: `Statement for ${customer.name || customer.ref}` }];
  }
  let numbers = invoiceNumbers.filter(Boolean);
  if (!numbers.length) {
    const invoices = await listInvoices(customer.ref);
    if (!invoices.length) throw new Error(`No invoices found in Sage for ${customer.name || customer.ref}.`);
    const chosen = which === "unpaid" ? invoices.filter((i) => i.outstanding > 0) : invoices.slice(0, 1);
    numbers = (chosen.length ? chosen : invoices.slice(0, 1)).slice(0, 5).map((i) => i.number);
  }
  const out = [];
  for (const number of numbers) {
    let pdf = await call("invoicePdf", { number }, { binary: true });
    if (!pdf) {
      const data = await call("invoice", { number });
      if (!data) throw new Error(`Invoice ${number} not found in Sage.`);
      pdf = await buildInvoicePdf(normInvoice(data.invoice || data));
    }
    const f = saveFile(`Invoice ${number}.pdf`, pdf, "sage");
    out.push({ fileId: f.id, name: f.name, label: `Invoice ${number}` });
  }
  return out;
}

export async function testConnection() {
  let total = 0;
  for (const q of ["ltd", "store", "food"]) { total = (await findCustomers(q)).length; if (total) break; }
  return total ? `Connected to the sales dashboard. A test search found ${total} Sage customer(s).`
    : "Logged in to the sales dashboard, but a test search found no customers. Check the 'customers' address under Advanced.";
}
