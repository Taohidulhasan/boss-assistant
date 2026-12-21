import { DatabaseSync } from "node:sqlite";
import fs from "node:fs";
import path from "node:path";
import { config } from "./config.js";

fs.mkdirSync(config.dataDir, { recursive: true });
fs.mkdirSync(path.join(config.dataDir, "files"), { recursive: true });

export const db = new DatabaseSync(path.join(config.dataDir, "assistant.db"));
db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");

db.exec(`
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT);

CREATE TABLE IF NOT EXISTS accounts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  type TEXT NOT NULL,            -- gmail | outlook | whatsapp
  label TEXT,
  address TEXT,
  tokens TEXT,                   -- JSON
  cursor TEXT,                   -- last-seen marker for polling
  status TEXT DEFAULT 'connected',
  error TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS contacts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  aliases TEXT,                  -- comma separated nicknames, e.g. "Tulu bhai, Tulu"
  whatsapp TEXT,                 -- E.164 digits, e.g. 353871234567
  email TEXT,
  sage_ref TEXT,                 -- customer account ref in Sage
  notes TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  account_id INTEGER,
  channel TEXT NOT NULL,         -- gmail | outlook | whatsapp
  external_id TEXT,
  thread_id TEXT,
  from_name TEXT,
  from_addr TEXT,
  subject TEXT,
  body TEXT,
  received_at TEXT,
  contact_id INTEGER,
  analysis TEXT,                 -- JSON from the AI
  meta TEXT,                     -- JSON: ids needed to reply in the same thread
  created_at TEXT DEFAULT (datetime('now')),
  UNIQUE(channel, external_id)
);

-- Everything that needs the boss: drafts, documents to send, voice actions, reminders.
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL,            -- reply | send_document | voice_action | reminder | info
  title TEXT,
  message_id INTEGER,
  contact_id INTEGER,
  payload TEXT,                  -- JSON
  status TEXT DEFAULT 'pending', -- pending | sent | done | dismissed | failed
  result TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS files (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT, mime TEXT, path TEXT, source TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS reminders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  text TEXT NOT NULL,
  due_at TEXT NOT NULL,          -- ISO UTC
  status TEXT DEFAULT 'scheduled', -- scheduled | fired | done | cancelled
  created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS push_subs (
  endpoint TEXT PRIMARY KEY, data TEXT, created_at TEXT DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS ai_usage (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT DEFAULT (datetime('now')),
  model TEXT, purpose TEXT, input_tokens INTEGER, output_tokens INTEGER, cost_usd REAL
);

-- Boss's own to-do list (Task Management tile). Separate from "tasks", which are approval items.
CREATE TABLE IF NOT EXISTS todos (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  text TEXT NOT NULL,
  due_at TEXT,                   -- ISO UTC or NULL
  customer TEXT,
  priority TEXT DEFAULT 'normal', -- normal | urgent
  source TEXT DEFAULT 'manual',  -- manual | voice | whatsapp | email | call
  status TEXT DEFAULT 'open',    -- open | done
  done_at TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

-- Delivery routes for Call Customer.
CREATE TABLE IF NOT EXISTS routes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  weekday INTEGER NOT NULL,      -- 1 = Monday ... 7 = Sunday
  position INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS route_customers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  route_id INTEGER NOT NULL REFERENCES routes(id) ON DELETE CASCADE,
  name TEXT NOT NULL,
  phone TEXT,
  sage_ref TEXT,
  contact_id INTEGER,
  position INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS call_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  customer_key TEXT,             -- "a:<Sage ref>" for dashboard routes, "r:<id>" for routes typed in the app
  outcome TEXT NOT NULL,         -- called | no_answer | ordered | no_order | call_back
  note TEXT,
  ts TEXT DEFAULT (datetime('now'))
);

-- Every message the assistant sent for the boss (for "who did we chase in the last 4 weeks").
CREATE TABLE IF NOT EXISTS sent_log (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT DEFAULT (datetime('now')),
  kind TEXT,                     -- statement | invoice | payment_request | order_link | reply | message
  channel TEXT,
  contact_name TEXT,
  address TEXT,
  sage_ref TEXT,
  amount REAL,
  task_id INTEGER
);

CREATE TABLE IF NOT EXISTS activity (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  ts TEXT DEFAULT (datetime('now')), text TEXT
);
`);

export function getSetting(key, fallback = null) {
  const row = db.prepare("SELECT value FROM settings WHERE key = ?").get(key);
  if (!row) return fallback;
  try { return JSON.parse(row.value); } catch { return row.value; }
}
export function setSetting(key, value) {
  db.prepare("INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value")
    .run(key, JSON.stringify(value));
}
export function log(text) {
  db.prepare("INSERT INTO activity(text) VALUES(?)").run(String(text).slice(0, 1000));
}
export function parseJSON(s, fallback = null) {
  if (s == null) return fallback;
  try { return JSON.parse(s); } catch { return fallback; }
}
export function touchTask(id, fields) {
  const sets = Object.keys(fields).map((k) => `${k} = ?`).join(", ");
  db.prepare(`UPDATE tasks SET ${sets}, updated_at = datetime('now') WHERE id = ?`)
    .run(...Object.values(fields), id);
}
export function createTask({ kind, title, message_id = null, contact_id = null, payload = {} }) {
  const r = db.prepare("INSERT INTO tasks(kind,title,message_id,contact_id,payload) VALUES(?,?,?,?,?)")
    .run(kind, title, message_id, contact_id, JSON.stringify(payload));
  return Number(r.lastInsertRowid);
}
