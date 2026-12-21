// Shared OAuth helpers for Gmail (Google) and Outlook (Microsoft).
import crypto from "node:crypto";
import { config } from "../config.js";
import { db, getSetting, parseJSON } from "../db.js";

const pending = new Map(); // state -> {provider, created}

function creds(provider) {
  const s = getSetting(provider === "gmail" ? "google_oauth" : "microsoft_oauth", {}) || {};
  if (provider === "gmail") return { clientId: s.clientId || config.google.clientId, clientSecret: s.clientSecret || config.google.clientSecret };
  return { clientId: s.clientId || config.microsoft.clientId, clientSecret: s.clientSecret || config.microsoft.clientSecret, tenant: s.tenant || config.microsoft.tenant };
}
export function oauthConfigured(provider) { const c = creds(provider); return !!(c.clientId && c.clientSecret); }

const redirectUri = (provider) => `${config.publicUrl}/oauth/${provider}/callback`;

const P = {
  gmail: {
    auth: () => "https://accounts.google.com/o/oauth2/v2/auth",
    token: () => "https://oauth2.googleapis.com/token",
    scope: "openid email https://www.googleapis.com/auth/gmail.modify",
    extra: { access_type: "offline", prompt: "consent" },
  },
  outlook: {
    auth: (c) => `https://login.microsoftonline.com/${c.tenant}/oauth2/v2.0/authorize`,
    token: (c) => `https://login.microsoftonline.com/${c.tenant}/oauth2/v2.0/token`,
    scope: "offline_access openid email User.Read Mail.ReadWrite Mail.Send",
    extra: { prompt: "select_account" },
  },
};

export function authUrl(provider) {
  const c = creds(provider);
  if (!c.clientId) throw new Error(`${provider} sign-in is not set up yet (Settings > Email setup).`);
  const state = crypto.randomBytes(16).toString("hex");
  pending.set(state, { provider, created: Date.now() });
  const q = new URLSearchParams({ client_id: c.clientId, redirect_uri: redirectUri(provider), response_type: "code", scope: P[provider].scope, state, ...P[provider].extra });
  return `${P[provider].auth(c)}?${q}`;
}

async function tokenRequest(provider, body) {
  const c = creds(provider);
  const res = await fetch(P[provider].token(c), {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ client_id: c.clientId, client_secret: c.clientSecret, ...body }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`${provider} sign-in failed: ${data.error_description || data.error || res.status}`);
  return { ...data, expires_at: Date.now() + (data.expires_in || 3600) * 1000 - 60000 };
}

export async function exchangeCode(provider, code, state) {
  const p = pending.get(state);
  pending.delete(state);
  if (!p || p.provider !== provider || Date.now() - p.created > 15 * 60000) throw new Error("Sign-in link expired. Please try again.");
  return tokenRequest(provider, { grant_type: "authorization_code", code, redirect_uri: redirectUri(provider) });
}

// Returns a valid access token for an account row, refreshing if needed.
export async function accessToken(account) {
  const t = parseJSON(account.tokens, {});
  if (t.access_token && t.expires_at > Date.now()) return t.access_token;
  if (!t.refresh_token) throw new Error("Sign-in expired. Please reconnect this account.");
  const fresh = await tokenRequest(account.type, { grant_type: "refresh_token", refresh_token: t.refresh_token });
  const merged = { ...t, ...fresh, refresh_token: fresh.refresh_token || t.refresh_token };
  db.prepare("UPDATE accounts SET tokens = ?, status = 'connected', error = NULL WHERE id = ?").run(JSON.stringify(merged), account.id);
  account.tokens = JSON.stringify(merged);
  return merged.access_token;
}

export function idTokenEmail(idToken) {
  try { return JSON.parse(Buffer.from(idToken.split(".")[1], "base64url").toString()).email || ""; } catch { return ""; }
}
