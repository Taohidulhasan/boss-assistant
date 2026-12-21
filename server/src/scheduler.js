// Background jobs: check email every few minutes, fire reminders, morning brief.
import { config } from "./config.js";
import { db, createTask, log, getSetting, setSetting } from "./db.js";
import { pollAccount } from "./connectors/email.js";
import { handleIncoming } from "./processor.js";
import { notify } from "./push.js";

let polling = false;
export async function pollEmailOnce() {
  if (polling) return;
  polling = true;
  try {
    const accounts = db.prepare("SELECT * FROM accounts WHERE type IN ('gmail','outlook','imap') AND status != 'paused'").all();
    for (const acc of accounts) {
      try {
        const msgs = await pollAccount(acc);
        for (const m of msgs) await handleIncoming(acc, acc.type, m);
        if (acc.status === "error") db.prepare("UPDATE accounts SET status='connected', error=NULL WHERE id=?").run(acc.id);
      } catch (e) {
        db.prepare("UPDATE accounts SET status='error', error=? WHERE id=?").run(e.message.slice(0, 300), acc.id);
        log(`${acc.type} ${acc.address}: ${e.message}`);
      }
    }
  } finally { polling = false; }
}

export async function fireReminders() {
  const due = db.prepare("SELECT * FROM reminders WHERE status = 'scheduled' AND due_at <= ?").all(new Date().toISOString());
  for (const r of due) {
    db.prepare("UPDATE reminders SET status = 'fired' WHERE id = ?").run(r.id);
    const taskId = createTask({ kind: "reminder", title: r.text, payload: { reminderId: r.id, due_at: r.due_at } });
    await notify({ title: "⏰ Reminder", body: r.text, url: `/#task-${taskId}`, tag: `reminder-${r.id}` });
  }
}

function localParts(d = new Date()) {
  const f = new Intl.DateTimeFormat("en-GB", { timeZone: config.timezone, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false });
  const p = Object.fromEntries(f.formatToParts(d).map((x) => [x.type, x.value]));
  return { date: `${p.year}-${p.month}-${p.day}`, hm: `${p.hour}:${p.minute}` };
}

export async function morningBrief() {
  const time = getSetting("morning_brief_time", "08:30");
  if (!time) return;
  const { date, hm } = localParts();
  if (hm < time || getSetting("last_brief_date") === date) return;
  setSetting("last_brief_date", date);
  const pending = db.prepare("SELECT kind, COUNT(*) n FROM tasks WHERE status='pending' GROUP BY kind").all();
  const today = db.prepare("SELECT text FROM reminders WHERE status='scheduled' AND due_at < datetime('now','+1 day')").all();
  const n = Object.fromEntries(pending.map((r) => [r.kind, r.n]));
  const parts = [];
  if (n.send_document) parts.push(`${n.send_document} document request(s)`);
  if (n.reply) parts.push(`${n.reply} repl${n.reply === 1 ? "y" : "ies"} to approve`);
  if (today.length) parts.push(`${today.length} reminder(s) today`);
  await notify({ title: "☀️ Good morning", body: parts.length ? `Waiting for you: ${parts.join(", ")}.` : "Nothing waiting. Have a good day!", url: "/" });
  log("Morning brief sent");
}

export function startScheduler() {
  setInterval(() => pollEmailOnce().catch((e) => console.error(e)), config.emailPollSeconds * 1000);
  setInterval(() => { fireReminders().catch(console.error); morningBrief().catch(console.error); }, 30 * 1000);
  setTimeout(() => pollEmailOnce().catch(console.error), 5000);
}

export { localParts };
