// WhatsApp Business Platform (Cloud API). Works with "coexistence", so the same number keeps
// working in the WhatsApp Business app on the phone. Only 1-to-1 chats reach the webhook.
import crypto from "node:crypto";
import fs from "node:fs";
import { config } from "../config.js";
import { db, getSetting } from "../db.js";

export function waSettings() {
  const s = getSetting("whatsapp", {}) || {};
  return {
    token: s.token || config.whatsapp.token,
    phoneNumberId: s.phoneNumberId || config.whatsapp.phoneNumberId,
    verifyToken: s.verifyToken || config.whatsapp.verifyToken,
    appSecret: s.appSecret || config.whatsapp.appSecret,
    graphVersion: s.graphVersion || config.whatsapp.graphVersion,
    // Approved message templates, used when the customer hasn't messaged in the last 24 hours.
    textTemplate: s.textTemplate || "",          // template with one body variable {{1}}
    documentTemplate: s.documentTemplate || "",  // template with a DOCUMENT header and one body variable {{1}}
    templateLang: s.templateLang || "en",
  };
}
export function waConfigured() { const s = waSettings(); return !!(s.token && s.phoneNumberId); }

const graph = (s, path) => `https://graph.facebook.com/${s.graphVersion}/${path}`;

export function verifySignature(rawBody, header) {
  const { appSecret } = waSettings();
  if (!appSecret) return true; // not configured: accept (set WA_APP_SECRET in production)
  if (!header?.startsWith("sha256=")) return false;
  const expected = crypto.createHmac("sha256", appSecret).update(rawBody).digest("hex");
  const a = Buffer.from(header.slice(7)), b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// Turn a webhook body into simple incoming messages.
export function parseWebhook(body) {
  const out = [];
  for (const entry of body?.entry || []) {
    for (const change of entry.changes || []) {
      const v = change.value || {};
      const names = Object.fromEntries((v.contacts || []).map((c) => [c.wa_id, c.profile?.name || ""]));
      for (const m of v.messages || []) {
        let text = "";
        if (m.type === "text") text = m.text?.body || "";
        else if (m.type === "button") text = m.button?.text || "";
        else if (m.type === "interactive") text = m.interactive?.button_reply?.title || m.interactive?.list_reply?.title || "";
        else if (m.type === "audio") text = "[Voice note — open WhatsApp to listen]";
        else if (["image", "document", "video"].includes(m.type)) text = `[${m.type}] ${m[m.type]?.caption || m[m.type]?.filename || ""}`.trim();
        else text = `[${m.type} message]`;
        out.push({
          externalId: m.id, threadId: m.from, fromName: names[m.from] || "", fromAddr: m.from,
          subject: "", body: text, receivedAt: new Date(Number(m.timestamp) * 1000).toISOString(),
        });
      }
    }
  }
  return out;
}

async function api(path, opts) {
  const s = waSettings();
  if (!waConfigured()) throw new Error("WhatsApp is not connected yet (Settings > WhatsApp).");
  const res = await fetch(graph(s, path), { ...opts, headers: { Authorization: `Bearer ${s.token}`, ...(opts.headers || {}) } });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`WhatsApp error: ${data?.error?.message || res.status}`);
  return data;
}

export function lastInboundAt(number) {
  const r = db.prepare("SELECT MAX(received_at) t FROM messages WHERE channel='whatsapp' AND from_addr = ?").get(number);
  return r?.t ? new Date(r.t) : null;
}
const inWindow = (number) => { const t = lastInboundAt(number); return !!t && Date.now() - t.getTime() < 23.5 * 3600 * 1000; };

async function uploadMedia(file) {
  const s = waSettings();
  const form = new FormData();
  form.append("messaging_product", "whatsapp");
  form.append("type", file.mime || "application/pdf");
  form.append("file", new Blob([fs.readFileSync(file.path)], { type: file.mime || "application/pdf" }), file.name);
  const data = await api(`${s.phoneNumberId}/media`, { method: "POST", body: form });
  return data.id;
}

const send = (payload) => api(`${waSettings().phoneNumberId}/messages`, {
  method: "POST", headers: { "Content-Type": "application/json" },
  body: JSON.stringify({ messaging_product: "whatsapp", recipient_type: "individual", ...payload }),
});

export function normaliseNumber(n = "") {
  let d = String(n).replace(/[^\d+]/g, "");
  if (d.startsWith("+")) d = d.slice(1);
  else if (d.startsWith("00")) d = d.slice(2);
  else if (d.startsWith("0")) d = "353" + d.slice(1); // Irish local number
  return d;
}

// Send text and/or documents to a number. Returns a short status for the boss.
export async function sendWhatsApp({ to, text = "", fileIds = [] }) {
  const s = waSettings();
  const number = normaliseNumber(to);
  const files = fileIds.map((id) => db.prepare("SELECT * FROM files WHERE id = ?").get(id)).filter(Boolean);
  const open = inWindow(number);

  if (!open) {
    // Outside the 24-hour window WhatsApp only allows pre-approved templates.
    if (files.length && s.documentTemplate) {
      for (const f of files) {
        const mediaId = await uploadMedia(f);
        await send({ to: number, type: "template", template: { name: s.documentTemplate, language: { code: s.templateLang }, components: [
          { type: "header", parameters: [{ type: "document", document: { id: mediaId, filename: f.name } }] },
          { type: "body", parameters: [{ type: "text", text: (text || f.name).replace(/\s*\n\s*/g, " ").slice(0, 900) }] },
        ] } });
      }
      return `Sent ${files.length} document(s) on WhatsApp using your approved template.`;
    }
    if (!files.length && s.textTemplate) {
      await send({ to: number, type: "template", template: { name: s.textTemplate, language: { code: s.templateLang }, components: [
        { type: "body", parameters: [{ type: "text", text: text.replace(/\s*\n\s*/g, " ").slice(0, 900) }] },
      ] } });
      return "Sent on WhatsApp using your approved template.";
    }
    throw new Error("This customer hasn't messaged you in the last 24 hours, so WhatsApp only allows an approved template. Add one in Settings > WhatsApp, or forward it from your phone.");
  }

  for (const [i, f] of files.entries()) {
    const mediaId = await uploadMedia(f);
    await send({ to: number, type: "document", document: { id: mediaId, filename: f.name, ...(i === 0 && text ? { caption: text.slice(0, 1000) } : {}) } });
  }
  if (!files.length && text) await send({ to: number, type: "text", text: { body: text, preview_url: true } });
  return files.length ? `Sent ${files.length} document(s) on WhatsApp.` : "Sent on WhatsApp.";
}

export async function testConnection() {
  const s = waSettings();
  const d = await api(`${s.phoneNumberId}?fields=display_phone_number,verified_name`, { method: "GET" });
  return `Connected to ${d.verified_name || "WhatsApp"} (${d.display_phone_number || s.phoneNumberId}).`;
}
