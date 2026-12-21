// Any other mailbox (e.g. name@yourcompany.ie on the web host's mail server) via IMAP + SMTP.
// Settings are stored on the account row: { imapHost, imapPort, smtpHost, smtpPort, user, pass }.
import { ImapFlow } from "imapflow";
import nodemailer from "nodemailer";
import { simpleParser } from "mailparser";
import { db, parseJSON } from "../db.js";

function cfg(account) { return parseJSON(account.tokens, {}); }

function imapClient(c) {
  return new ImapFlow({
    host: c.imapHost, port: Number(c.imapPort || 993), secure: Number(c.imapPort || 993) === 993,
    auth: { user: c.user, pass: c.pass }, logger: false,
    tls: { rejectUnauthorized: c.allowSelfSigned ? false : true },
    socketTimeout: 60000,
  });
}
function smtpTransport(c) {
  const port = Number(c.smtpPort || 465);
  return nodemailer.createTransport({
    host: c.smtpHost || c.imapHost, port, secure: port === 465, requireTLS: port === 587,
    auth: { user: c.user, pass: c.pass },
    tls: { rejectUnauthorized: c.allowSelfSigned ? false : true },
  });
}

// Used when adding the mailbox: checks both reading and sending work.
export async function testImapSettings(c) {
  const client = imapClient(c);
  await client.connect();
  const box = await client.mailboxOpen("INBOX", { readOnly: true });
  await client.logout();
  await smtpTransport(c).verify();
  return { uidNext: box.uidNext };
}

function stripQuoted(text = "") {
  const cut = text.search(/\n(On .{5,200} wrote:|-{2,} ?Original Message|From: .+\nSent: )/i);
  return (cut > 0 ? text.slice(0, cut) : text).trim();
}

export async function pollImap(account) {
  const c = cfg(account);
  const client = imapClient(c);
  await client.connect();
  const out = [];
  try {
    const box = await client.mailboxOpen("INBOX", { readOnly: true });
    const fresh = account.cursor == null || account.cursor === "";
    let last = Number(account.cursor || 0);
    if (fresh || last >= box.uidNext) last = box.uidNext - 1; // first run, or server renumbered: start from now
    const range = `${last + 1}:*`;
    let newest = last;
    if (box.exists && last + 1 < box.uidNext) {
      for await (const msg of client.fetch(range, { uid: true, source: true, internalDate: true }, { uid: true })) {
        if (msg.uid <= last) continue;
        newest = Math.max(newest, msg.uid);
        const p = await simpleParser(msg.source);
        const from = p.from?.value?.[0] || {};
        if ((from.address || "").toLowerCase() === (c.user || "").toLowerCase()) continue;
        out.push({
          externalId: `${account.id}:${box.uidValidity}:${msg.uid}`, threadId: p.messageId,
          fromName: from.name || "", fromAddr: from.address || "",
          subject: p.subject || "", body: stripQuoted(p.text || ""),
          receivedAt: (p.date || msg.internalDate || new Date()).toISOString(),
          meta: { messageIdHeader: p.messageId, references: [].concat(p.references || []).join(" ") },
        });
      }
    }
    db.prepare("UPDATE accounts SET cursor = ? WHERE id = ?").run(String(newest), account.id);
  } finally {
    await client.logout().catch(() => {});
  }
  return out;
}

async function appendTo(c, specialUse, fallbackNames, raw, flags) {
  const client = imapClient(c);
  await client.connect();
  try {
    const list = await client.list();
    const box = list.find((b) => b.specialUse === specialUse) || list.find((b) => fallbackNames.includes(b.name.toLowerCase()) || fallbackNames.includes(b.path.toLowerCase()));
    if (!box) return false;
    await client.append(box.path, raw, flags);
    return true;
  } finally { await client.logout().catch(() => {}); }
}

export async function imapSend(account, { to, subject, text, attachments = [], replyTo, draftOnly }) {
  const c = cfg(account);
  const mail = {
    from: c.displayName ? `"${c.displayName}" <${c.user}>` : c.user, to, subject, text,
    inReplyTo: replyTo?.messageIdHeader || undefined,
    references: [replyTo?.references, replyTo?.messageIdHeader].filter(Boolean).join(" ") || undefined,
    attachments: attachments.map((a) => ({ filename: a.name, content: a.data, contentType: a.mime })),
  };
  // Build the raw message once so the copy saved in Sent/Drafts is identical.
  const raw = await new Promise((resolve, reject) => {
    nodemailer.createTransport({ streamTransport: true, buffer: true, newline: "windows" })
      .sendMail(mail, (err, info) => (err ? reject(err) : resolve(info.message)));
  });
  if (draftOnly) {
    const ok = await appendTo(c, "\\Drafts", ["drafts", "inbox.drafts", "draft"], raw, ["\\Draft", "\\Seen"]);
    if (!ok) throw new Error("Couldn't find a Drafts folder in this mailbox.");
    return `Saved to Drafts in ${c.user}.`;
  }
  await smtpTransport(c).sendMail({ envelope: { from: c.user, to: to.split(",").map((s) => s.trim()) }, raw });
  await appendTo(c, "\\Sent", ["sent", "sent items", "sent messages", "inbox.sent"], raw, ["\\Seen"]).catch(() => {});
  return `Sent from ${c.user}.`;
}

// Search a folder (Inbox or Sent) for recent mail containing any of the words.
// Returns newest first: [{ date, from, to, subject, snippet }].
export async function searchMailbox(account, { box = "inbox", sinceDays = 15, words = [], limit = 200 } = {}) {
  const c = cfg(account);
  const client = imapClient(c);
  await client.connect();
  try {
    let path = "INBOX";
    if (box === "sent") {
      const list = await client.list();
      const sent = list.find((b) => b.specialUse === "\\Sent") || list.find((b) => ["sent", "sent items", "sent messages", "inbox.sent"].includes(b.path.toLowerCase()) || ["sent", "sent items", "sent messages"].includes(b.name.toLowerCase()));
      if (!sent) return [];
      path = sent.path;
    }
    await client.mailboxOpen(path, { readOnly: true });
    const since = new Date(Date.now() - sinceDays * 86400000);
    const query = { since };
    if (words.length) query.or = words.flatMap((w) => [{ subject: w }, { body: w }]);
    const uids = (await client.search(query, { uid: true })) || [];
    const pick = uids.slice(-limit);
    const out = [];
    if (!pick.length) return out;
    for await (const msg of client.fetch(pick, { uid: true, envelope: true, internalDate: true, source: { maxLength: 20000 } }, { uid: true })) {
      let snippet = "";
      try { const p = await simpleParser(msg.source); snippet = stripQuoted(p.text || "").slice(0, 1500); } catch { /* partial message */ }
      const env = msg.envelope || {};
      out.push({
        date: (env.date || msg.internalDate || new Date()).toISOString(),
        from: (env.from || []).map((a) => a.name || a.address).join(", "),
        fromAddr: env.from?.[0]?.address || "",
        to: (env.to || []).map((a) => a.name || a.address).join(", "),
        toAddr: env.to?.[0]?.address || "",
        subject: env.subject || "",
        snippet,
      });
    }
    return out.sort((a, b) => b.date.localeCompare(a.date));
  } finally {
    await client.logout().catch(() => {});
  }
}
