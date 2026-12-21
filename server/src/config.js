// Central config, read from environment (.env is loaded in server.js).
import path from "node:path";

const env = process.env;

export const config = {
  port: Number(env.PORT || 3000),
  // Public URL the phone and webhooks reach (e.g. a Cloudflare Tunnel address).
  publicUrl: (env.PUBLIC_URL || `http://localhost:${env.PORT || 3000}`).replace(/\/$/, ""),
  dataDir: path.resolve(env.DATA_DIR || "./data"),
  adminPassword: env.ADMIN_PASSWORD || "",
  sessionSecret: env.SESSION_SECRET || "",
  timezone: env.TZ || "Europe/Dublin",

  anthropicApiKey: env.ANTHROPIC_API_KEY || "",

  google: { clientId: env.GOOGLE_CLIENT_ID || "", clientSecret: env.GOOGLE_CLIENT_SECRET || "" },
  microsoft: {
    clientId: env.MS_CLIENT_ID || "",
    clientSecret: env.MS_CLIENT_SECRET || "",
    tenant: env.MS_TENANT || "common",
  },
  whatsapp: {
    token: env.WA_TOKEN || "",
    phoneNumberId: env.WA_PHONE_NUMBER_ID || "",
    verifyToken: env.WA_VERIFY_TOKEN || "",
    appSecret: env.WA_APP_SECRET || "",
    graphVersion: env.WA_GRAPH_VERSION || "v23.0",
  },
  sageBridge: {
    url: (env.SAGE_BRIDGE_URL || "").replace(/\/$/, ""),
    apiKey: env.SAGE_BRIDGE_KEY || "",
  },
  vapid: {
    publicKey: env.VAPID_PUBLIC_KEY || "",
    privateKey: env.VAPID_PRIVATE_KEY || "",
    subject: env.VAPID_SUBJECT || "mailto:admin@example.com",
  },
  emailPollSeconds: Number(env.EMAIL_POLL_SECONDS || 120),
};
