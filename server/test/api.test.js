// End-to-end tests of the API the native app uses: starts the real server on a spare port.
import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";

const PORT = 3900 + Math.floor(Math.random() * 90);
const BASE = `http://127.0.0.1:${PORT}`;
let proc, token;

async function api(method, url, body, { auth = true } = {}) {
  const res = await fetch(BASE + url, {
    method,
    headers: { "Content-Type": "application/json", ...(auth && token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const data = await res.json().catch(() => null);
  return { status: res.status, data };
}

before(async () => {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "boss-api-"));
  proc = spawn(process.execPath, ["--no-warnings", "src/server.js"], {
    cwd: path.resolve(import.meta.dirname, ".."),
    env: { ...process.env, PORT: String(PORT), DATA_DIR: dataDir, DASHBOARD_DB: path.join(dataDir, "none.db"), ADMIN_PASSWORD: "test-password-1", TZ: "Europe/Dublin", ANTHROPIC_API_KEY: "" },
    stdio: ["ignore", "pipe", "pipe"],
  });
  let err = "";
  proc.stderr.on("data", (d) => { err += d; });
  for (let i = 0; i < 50; i++) {
    try { await fetch(BASE + "/api/session"); return; } catch { await new Promise((r) => setTimeout(r, 100)); }
  }
  throw new Error("server did not start: " + err);
});
after(() => proc?.kill());

test("login gives a token, and the token opens the API", async () => {
  assert.equal((await api("GET", "/api/home", null, { auth: false })).status, 401);
  assert.equal((await api("POST", "/api/login", { password: "wrong" }, { auth: false })).status, 401);
  const r = await api("POST", "/api/login", { password: "test-password-1" }, { auth: false });
  assert.equal(r.status, 200);
  assert.match(r.data.token, /^\d+\.[\w-]+$/);
  token = r.data.token;
  const home = await api("GET", "/api/home");
  assert.equal(home.status, 200);
  assert.equal(typeof home.data.whatsapp, "number");
  const bad = await fetch(BASE + "/api/home", { headers: { Authorization: "Bearer 9999999999999.forged" } });
  assert.equal(bad.status, 401);
});

test("to-dos: add, list today, complete, snooze", async () => {
  const a = await api("POST", "/api/todos", { text: "Check Tulu bhai price list", priority: "urgent" });
  assert.equal(a.status, 200);
  assert.equal(a.data.priority, "urgent");
  const later = await api("POST", "/api/todos", { text: "Order boxes", dueLocal: "2099-01-01T10:00" });
  let today = (await api("GET", "/api/todos?filter=today")).data;
  assert.ok(today.some((t) => t.id === a.data.id));
  assert.ok(!today.some((t) => t.id === later.data.id), "future task is not in Today");
  assert.ok((await api("GET", "/api/todos?filter=all")).data.some((t) => t.id === later.data.id));
  const s = await api("PATCH", `/api/todos/${a.data.id}`, { snoozeMinutes: 60 });
  assert.ok(new Date(s.data.due_at) > new Date());
  await api("PATCH", `/api/todos/${a.data.id}`, { status: "done" });
  assert.ok((await api("GET", "/api/todos?filter=done")).data.some((t) => t.id === a.data.id));
  assert.equal((await api("POST", "/api/todos", { text: "  " })).status, 400);
});

test("routes and today's call list blink until called", async () => {
  const weekdayNow = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Europe/Dublin", weekday: "short" }).format(new Date())
    .replace(/Mon/, 1).replace(/Tue/, 2).replace(/Wed/, 3).replace(/Thu/, 4).replace(/Fri/, 5).replace(/Sat/, 6).replace(/Sun/, 7));
  const other = (weekdayNow % 7) + 1;
  const saved = await api("PUT", "/api/routes", [
    { name: "Today route", weekday: weekdayNow, customers: [{ name: "Rahim Grocers", phone: "+353871110001" }, { name: "Karim Halal", phone: "+353871110002" }] },
    { name: "Other route", weekday: other, customers: [{ name: "Not today", phone: "+353871110003" }] },
  ]);
  assert.equal(saved.status, 200);
  let calls = (await api("GET", "/api/calls")).data;
  assert.equal(calls.routes.length, 1);
  assert.equal(calls.toCall, 2);
  const [rahim, karim] = calls.routes[0].customers;
  assert.ok(rahim.blink && karim.blink);
  await api("POST", `/api/calls/${encodeURIComponent(rahim.key)}`, { outcome: "ordered" });
  const cb = await api("POST", `/api/calls/${encodeURIComponent(karim.key)}`, { outcome: "call_back", callbackLocal: "2099-01-01T15:30" });
  assert.ok(cb.data.reminder);
  calls = (await api("GET", "/api/calls")).data;
  assert.equal(calls.toCall, 0);
  assert.equal(calls.done, 1);
  assert.equal((await api("POST", `/api/calls/${encodeURIComponent(karim.key)}`, { outcome: "bogus" })).status, 400);
  assert.equal((await api("PUT", "/api/routes", [{ name: "", weekday: 9 }])).status, 400);
  assert.equal((await api("GET", "/api/routes")).data.length, 2, "a bad save leaves routes untouched");
});

test("voice commands without AI key fall back to rules", async () => {
  const todo = await api("POST", "/api/command", { text: "add task check the van tyres" });
  assert.equal(todo.data.parsed.action, "add_todo");
  assert.equal(todo.data.todo.source, "voice");
  const calls = await api("POST", "/api/command", { text: "who do I call today" });
  assert.equal(calls.data.parsed.action, "todays_calls");
  assert.ok(calls.data.calls);
  const callOne = await api("POST", "/api/command", { text: "call Rahim" });
  assert.equal(callOne.data.parsed.action, "call_customer");
  assert.equal(callOne.data.phones[0].phone, "+353871110001");
  const rem = await api("POST", "/api/command", { text: "remind me to check insurance" });
  assert.equal(rem.data.parsed.action, "create_reminder");
  const report = await api("POST", "/api/command", { text: "who did we send statements to in the last 4 weeks" });
  assert.equal(report.data.parsed.action, "sent_report");
  assert.equal(report.data.report.days, 28);
  const ins = await api("POST", "/api/command", { text: "is any insurance pending" });
  assert.equal(ins.data.parsed.action, "insurance_check");
  assert.match(ins.data.error || "", /mailbox/i, "no mailbox connected gives a clear message");
  const owe = await api("POST", "/api/command", { text: "who owes us money" });
  assert.equal(owe.data.parsed?.action ?? "list_debtors", "list_debtors");
});

test("debtors explain when the dashboard list is not connected", async () => {
  const r = await api("GET", "/api/debtors");
  assert.equal(r.status, 400);
  assert.match(r.data.error, /debtors list|dashboard/i);
});
