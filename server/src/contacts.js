// Contact matching: "Tulu bhai" -> saved contacts, best match first.
import { db } from "./db.js";

const HONORIFICS = /\b(bhai|bhaiya|bhaijan|bha|apa|apu|da|dada|bhabi|vai|sir|mr|mrs|ms|uncle|auntie|ji|sahib|saheb)\b/g;
const norm = (s = "") => s.toLowerCase().replace(HONORIFICS, " ").replace(/[^a-z0-9ঀ-৿ ]+/g, " ").replace(/\s+/g, " ").trim();

function similarity(a, b) {
  if (!a || !b) return 0;
  if (a === b) return 1;
  if (a.includes(b) || b.includes(a)) return 0.85;
  // token overlap + edit-distance on the first word (catches "Tulu" vs "Tullu")
  const ta = a.split(" "), tb = b.split(" ");
  const overlap = ta.filter((t) => tb.includes(t)).length / Math.max(ta.length, tb.length);
  const d = lev(ta[0], tb[0]);
  const fuzzy = 1 - d / Math.max(ta[0].length, tb[0].length);
  return Math.max(overlap * 0.9, fuzzy * 0.75);
}
function lev(a, b) {
  const m = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) m[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    m[i][j] = Math.min(m[i - 1][j] + 1, m[i][j - 1] + 1, m[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return m[a.length][b.length];
}

export function matchContacts(query, { channel = "any", limit = 5 } = {}) {
  const q = norm(query);
  const rows = db.prepare("SELECT * FROM contacts").all();
  const scored = rows.map((c) => {
    const names = [c.name, ...(c.aliases || "").split(",")].map(norm).filter(Boolean);
    return { ...c, score: Math.max(0, ...names.map((n) => similarity(q, n))) };
  }).filter((c) => c.score >= 0.45)
    .filter((c) => channel === "whatsapp" ? c.whatsapp : channel === "email" ? c.email : (c.whatsapp || c.email));
  return scored.sort((a, b) => b.score - a.score).slice(0, limit);
}

// Find the saved contact for an incoming message's sender.
export function contactForSender(channel, addr) {
  if (!addr) return null;
  if (channel === "whatsapp") {
    const digits = addr.replace(/\D/g, "");
    return db.prepare("SELECT * FROM contacts WHERE replace(replace(whatsapp,'+',''),' ','') = ?").get(digits) || null;
  }
  return db.prepare("SELECT * FROM contacts WHERE lower(email) = lower(?)").get(addr) || null;
}
