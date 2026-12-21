// Phone/PC notifications (Web Push). Keys are generated on first run and stored.
import * as webpush from "web-push";
import { config } from "./config.js";
import { db, getSetting, setSetting } from "./db.js";

function keys() {
  let k = config.vapid.publicKey ? { publicKey: config.vapid.publicKey, privateKey: config.vapid.privateKey } : getSetting("vapid");
  if (!k) { k = webpush.generateVAPIDKeys(); setSetting("vapid", k); }
  return k;
}
export function vapidPublicKey() { return keys().publicKey; }

export function saveSubscription(sub) {
  db.prepare("INSERT INTO push_subs(endpoint,data) VALUES(?,?) ON CONFLICT(endpoint) DO UPDATE SET data=excluded.data")
    .run(sub.endpoint, JSON.stringify(sub));
}

export async function notify({ title, body, url = "/", tag }) {
  const k = keys();
  webpush.setVapidDetails(config.vapid.subject, k.publicKey, k.privateKey);
  const subs = db.prepare("SELECT * FROM push_subs").all();
  await Promise.all(subs.map(async (s) => {
    try {
      await webpush.sendNotification(JSON.parse(s.data), JSON.stringify({ title, body, url, tag }), { TTL: 3600 });
    } catch (e) {
      if (e.statusCode === 404 || e.statusCode === 410) db.prepare("DELETE FROM push_subs WHERE endpoint = ?").run(s.endpoint);
      else console.error("push failed", e.statusCode || e.message);
    }
  }));
}
