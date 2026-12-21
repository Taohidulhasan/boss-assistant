// Simple login: one password for the boss (and staff they share it with).
import crypto from "node:crypto";
import { config } from "./config.js";
import { getSetting, setSetting } from "./db.js";

function secret() {
  if (config.sessionSecret) return config.sessionSecret;
  let s = getSetting("session_secret");
  if (!s) { s = crypto.randomBytes(32).toString("hex"); setSetting("session_secret", s); }
  return s;
}
const sign = (v) => crypto.createHmac("sha256", secret()).update(v).digest("base64url");

function passwordHash() {
  return getSetting("password_hash") || (config.adminPassword ? hash(config.adminPassword) : null);
}
function hash(pw, salt = crypto.randomBytes(16).toString("hex")) {
  return `${salt}:${crypto.scryptSync(pw, salt, 32).toString("hex")}`;
}
export function checkPassword(pw) {
  const h = passwordHash();
  if (!h) return false;
  const [salt, want] = h.split(":");
  const got = crypto.scryptSync(pw, salt, 32).toString("hex");
  return crypto.timingSafeEqual(Buffer.from(got), Buffer.from(want));
}
export function setPassword(pw) { setSetting("password_hash", hash(pw)); }
export function needsSetup() { return !passwordHash(); }

const COOKIE = "boss_session";
const DAYS = 60;
export function issueCookie(res) {
  const exp = Date.now() + DAYS * 86400000;
  const v = `${exp}.${sign(String(exp))}`;
  res.setHeader("Set-Cookie", `${COOKIE}=${v}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${DAYS * 86400}${config.publicUrl.startsWith("https") ? "; Secure" : ""}`);
}
// Native app: the same signed value, sent as "Authorization: Bearer <token>".
export function issueToken() {
  const exp = Date.now() + 365 * 86400000;
  return `${exp}.${sign(String(exp))}`;
}
function validValue(v) {
  const [exp, sig] = String(v || "").split(".");
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  const want = sign(exp);
  return sig.length === want.length && crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(want));
}
export function clearCookie(res) { res.setHeader("Set-Cookie", `${COOKIE}=; Path=/; Max-Age=0`); }

export function isAuthed(req) {
  const bearer = (req.headers.authorization || "").match(/^Bearer\s+(\S+)$/i);
  if (bearer) return validValue(bearer[1]);
  const m = (req.headers.cookie || "").match(new RegExp(`${COOKIE}=([^;]+)`));
  return m ? validValue(m[1]) : false;
}
export function requireAuth(req, res, next) {
  if (isAuthed(req)) return next();
  res.status(401).json({ error: "Please log in." });
}
