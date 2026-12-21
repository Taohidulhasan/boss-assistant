try { process.loadEnvFile(); } catch { /* no .env file: use real environment */ }

const { config } = await import("./config.js");
const { db, getSetting, setSetting, parseJSON, touchTask, log } = await import("./db.js");
const auth = await import("./auth.js");
const ai = await import("./ai.js");
const sage = await import("./connectors/sage.js");
const wa = await import("./connectors/whatsapp.js");
const oauth = await import("./connectors/oauth.js");
const { fetchProfileAddress } = await import("./connectors/email.js");
const proc = await import("./processor.js");
const push = await import("./push.js");
const sched = await import("./scheduler.js");
const feat = await import("./features.js");
const express = (await import("express")).default;
const path = await import("node:path");
const fs = await import("node:fs");

const app = express();
app.set("trust proxy", true);
const pub = path.resolve(import.meta.dirname, "../public");

// ---------- WhatsApp webhook (needs the raw body for signature check) ----------
app.get("/webhooks/whatsapp", (req, res) => {
  const s = wa.waSettings();
  if (req.query["hub.mode"] === "subscribe" && s.verifyToken && req.query["hub.verify_token"] === s.verifyToken) return res.send(req.query["hub.challenge"]);
  res.sendStatus(403);
});
app.post("/webhooks/whatsapp", express.raw({ type: "*/*", limit: "5mb" }), async (req, res) => {
  if (!wa.verifySignature(req.body, req.get("x-hub-signature-256"))) return res.sendStatus(401);
  res.sendStatus(200); // answer fast; process after
  try {
    const msgs = wa.parseWebhook(JSON.parse(req.body.toString("utf8")));
    for (const m of msgs) await proc.handleIncoming(null, "whatsapp", m);
  } catch (e) { log(`WhatsApp webhook: ${e.message}`); }
});

app.use(express.json({ limit: "2mb" }));

// ---------- login ----------
app.get("/api/session", (req, res) => res.json({ authed: auth.isAuthed(req), needsSetup: auth.needsSetup() }));
app.post("/api/setup", (req, res) => {
  if (!auth.needsSetup()) return res.status(400).json({ error: "Already set up." });
  const pw = String(req.body.password || "");
  if (pw.length < 8) return res.status(400).json({ error: "Use at least 8 characters." });
  auth.setPassword(pw); auth.issueCookie(res); res.json({ ok: true, token: auth.issueToken() });
});
const attempts = new Map();
app.post("/api/login", (req, res) => {
  const key = req.ip; const a = attempts.get(key) || { n: 0, t: Date.now() };
  if (Date.now() - a.t > 15 * 60000) { a.n = 0; a.t = Date.now(); }
  if (a.n >= 10) return res.status(429).json({ error: "Too many tries. Wait 15 minutes." });
  if (!auth.checkPassword(String(req.body.password || ""))) { a.n++; attempts.set(key, a); return res.status(401).json({ error: "Wrong password." }); }
  attempts.delete(key); auth.issueCookie(res); res.json({ ok: true, token: auth.issueToken() });
});
app.post("/api/logout", (req, res) => { auth.clearCookie(res); res.json({ ok: true }); });

// ---------- OAuth for Gmail / Outlook ----------
app.get("/oauth/:provider/start", (req, res) => {
  if (!auth.isAuthed(req)) return res.redirect("/");
  try { res.redirect(oauth.authUrl(req.params.provider)); } catch (e) { res.redirect(`/#settings?error=${encodeURIComponent(e.message)}`); }
});
app.get("/oauth/:provider/callback", async (req, res) => {
  const provider = req.params.provider;
  try {
    if (!auth.isAuthed(req)) throw new Error("Please log in first.");
    if (req.query.error) throw new Error(String(req.query.error_description || req.query.error));
    const tokens = await oauth.exchangeCode(provider, String(req.query.code), String(req.query.state));
    const address = (await fetchProfileAddress(provider, tokens)) || oauth.idTokenEmail(tokens.id_token || "");
    const existing = db.prepare("SELECT id FROM accounts WHERE type = ? AND lower(address) = lower(?)").get(provider, address);
    const cursor = provider === "gmail" ? String(Date.now()) : new Date().toISOString();
    if (existing) db.prepare("UPDATE accounts SET tokens=?, status='connected', error=NULL WHERE id=?").run(JSON.stringify(tokens), existing.id);
    else db.prepare("INSERT INTO accounts(type,label,address,tokens,cursor) VALUES(?,?,?,?,?)").run(provider, provider === "gmail" ? "Gmail" : "Outlook", address, JSON.stringify(tokens), cursor);
    log(`Connected ${provider} ${address}`);
    res.redirect("/#settings?connected=" + encodeURIComponent(address));
  } catch (e) {
    res.redirect(`/#settings?error=${encodeURIComponent(e.message)}`);
  }
});

// ---------- everything below needs login ----------
const api = express.Router();
api.use(auth.requireAuth);
const wrap = (fn) => (req, res) => Promise.resolve(fn(req, res)).catch((e) => res.status(400).json({ error: e.message }));

function taskView(t) {
  const payload = parseJSON(t.payload, {});
  const message = t.message_id ? db.prepare("SELECT id, channel, from_name, from_addr, subject, body, received_at, analysis FROM messages WHERE id=?").get(t.message_id) : null;
  if (message) message.analysis = parseJSON(message.analysis, {});
  const contact = t.contact_id ? db.prepare("SELECT * FROM contacts WHERE id=?").get(t.contact_id) : null;
  return { ...t, payload, message, contact };
}

api.get("/overview", (req, res) => {
  const tasks = db.prepare("SELECT * FROM tasks WHERE status IN ('pending','failed') ORDER BY id DESC LIMIT 100").all().map(taskView);
  const accounts = db.prepare("SELECT id,type,label,address,status,error FROM accounts").all();
  const reminders = db.prepare("SELECT * FROM reminders WHERE status='scheduled' ORDER BY due_at LIMIT 20").all();
  res.json({
    tasks, accounts, reminders, usage: ai.usageSummary(),
    connections: { whatsapp: wa.waConfigured(), sage: sage.sageConfigured(), ai: ai.aiEnabled(), gmailSetup: oauth.oauthConfigured("gmail"), outlookSetup: oauth.oauthConfigured("outlook") },
    profile: getSetting("business_profile", {}),
  });
});

api.get("/tasks", (req, res) => {
  const status = String(req.query.status || "done");
  const rows = status === "history"
    ? db.prepare("SELECT * FROM tasks WHERE status NOT IN ('pending') ORDER BY updated_at DESC LIMIT 100").all()
    : db.prepare("SELECT * FROM tasks WHERE status = ? ORDER BY id DESC LIMIT 100").all(status);
  res.json(rows.map(taskView));
});
api.get("/tasks/:id", (req, res) => {
  const t = db.prepare("SELECT * FROM tasks WHERE id=?").get(req.params.id);
  t ? res.json(taskView(t)) : res.status(404).json({ error: "Not found" });
});
api.post("/tasks/:id/approve", wrap(async (req, res) => {
  const { text, fileIds, draftOnly, to, channel } = req.body || {};
  const result = await proc.approveTask(Number(req.params.id), { text, fileIds, draftOnly: !!draftOnly, to, channel });
  res.json({ ok: true, result });
}));
api.post("/tasks/:id/status", wrap(async (req, res) => {
  const status = req.body.status;
  if (!["dismissed", "done", "pending"].includes(status)) throw new Error("Bad status");
  touchTask(Number(req.params.id), { status });
  const t = db.prepare("SELECT * FROM tasks WHERE id=?").get(req.params.id);
  if (t?.kind === "reminder" && status === "done") db.prepare("UPDATE reminders SET status='done' WHERE id=?").run(parseJSON(t.payload, {}).reminderId);
  res.json({ ok: true });
}));
api.post("/tasks/:id/snooze", wrap(async (req, res) => {
  const t = db.prepare("SELECT * FROM tasks WHERE id=?").get(req.params.id);
  const minutes = Number(req.body.minutes || 60);
  db.prepare("INSERT INTO reminders(text,due_at) VALUES(?,?)").run(t.title, new Date(Date.now() + minutes * 60000).toISOString());
  touchTask(t.id, { status: "done" });
  res.json({ ok: true });
}));
api.post("/tasks/:id/redraft", wrap(async (req, res) => {
  const t = taskView(db.prepare("SELECT * FROM tasks WHERE id=?").get(req.params.id));
  const r = await ai.redraft({ original: t.message?.body || "", currentDraft: req.body.current ?? t.payload.draft ?? t.payload.text ?? "", instruction: String(req.body.instruction || "") });
  res.json(r);
}));
api.post("/tasks/:id/customer", wrap(async (req, res) => {
  const t = db.prepare("SELECT * FROM tasks WHERE id=?").get(req.params.id);
  const payload = parseJSON(t.payload, {});
  if (req.body.document) payload.document = { ...payload.document, ...req.body.document };
  await proc.prepareDocuments(t, payload, { ref: String(req.body.ref), name: String(req.body.name || "") });
  res.json(taskView(db.prepare("SELECT * FROM tasks WHERE id=?").get(t.id)));
}));

api.post("/tasks/:id/retry", wrap(async (req, res) => {
  const t = db.prepare("SELECT * FROM tasks WHERE id=?").get(req.params.id);
  const payload = parseJSON(t.payload, {});
  const contact = t.contact_id ? db.prepare("SELECT * FROM contacts WHERE id=?").get(t.contact_id) : null;
  const msg = t.message_id ? db.prepare("SELECT from_name FROM messages WHERE id=?").get(t.message_id) : null;
  const { customer, candidates } = await proc.resolveSageCustomer(contact, msg?.from_name || contact?.name);
  if (customer) await proc.prepareDocuments(t, payload, customer);
  else { payload.candidates = candidates; payload.needsCustomer = true; payload.error = candidates.length ? "Several Sage customers match. Pick the right one." : "Couldn't find this customer in Sage. Search by name below."; touchTask(t.id, { payload: JSON.stringify(payload) }); }
  res.json(taskView(db.prepare("SELECT * FROM tasks WHERE id=?").get(t.id)));
}));
api.get("/messages", (req, res) => {
  const rows = db.prepare("SELECT id, channel, from_name, from_addr, subject, substr(body,1,400) body, received_at, analysis, contact_id FROM messages ORDER BY received_at DESC LIMIT 100").all();
  res.json(rows.map((r) => ({ ...r, analysis: parseJSON(r.analysis, {}) })));
});

api.get("/files/:id", (req, res) => {
  const f = db.prepare("SELECT * FROM files WHERE id=?").get(req.params.id);
  if (!f || !fs.existsSync(f.path)) return res.sendStatus(404);
  res.setHeader("Content-Type", f.mime);
  res.setHeader("Content-Disposition", `${req.query.download ? "attachment" : "inline"}; filename="${f.name}"`);
  fs.createReadStream(f.path).pipe(res);
});

// contacts
api.get("/contacts", (req, res) => res.json(db.prepare("SELECT * FROM contacts ORDER BY name COLLATE NOCASE").all()));
api.post("/contacts", wrap(async (req, res) => {
  const c = req.body;
  if (!c.name) throw new Error("Name is required.");
  const vals = [c.name, c.aliases || "", c.whatsapp ? wa.normaliseNumber(c.whatsapp) : "", c.email || "", c.sage_ref || "", c.notes || ""];
  if (c.id) db.prepare("UPDATE contacts SET name=?, aliases=?, whatsapp=?, email=?, sage_ref=?, notes=? WHERE id=?").run(...vals, c.id);
  else db.prepare("INSERT INTO contacts(name,aliases,whatsapp,email,sage_ref,notes) VALUES(?,?,?,?,?,?)").run(...vals);
  res.json({ ok: true });
}));
api.delete("/contacts/:id", (req, res) => { db.prepare("DELETE FROM contacts WHERE id=?").run(req.params.id); res.json({ ok: true }); });

// reminders
api.get("/reminders", (req, res) => res.json(db.prepare("SELECT * FROM reminders WHERE status IN ('scheduled','fired') ORDER BY due_at").all()));
api.post("/reminders", wrap(async (req, res) => {
  const due = new Date(req.body.due_at);
  if (!req.body.text || isNaN(due)) throw new Error("Text and a valid date/time are required.");
  db.prepare("INSERT INTO reminders(text,due_at) VALUES(?,?)").run(String(req.body.text), due.toISOString());
  res.json({ ok: true });
}));
api.delete("/reminders/:id", (req, res) => { db.prepare("UPDATE reminders SET status='cancelled' WHERE id=?").run(req.params.id); res.json({ ok: true }); });

// voice / typed commands
function localToUtc(local) {
  // "YYYY-MM-DDTHH:mm" in the business time zone -> Date (handles Irish summer time)
  const [d, t = "09:00"] = String(local).split("T");
  const asUtc = Date.parse(`${d}T${t.slice(0, 5)}:00Z`);
  const offsetAt = (ts) => {
    const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: config.timezone, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(ts)).map((x) => [x.type, x.value]));
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - ts;
  };
  return new Date(asUtc - offsetAt(asUtc - offsetAt(asUtc)));
}
api.post("/command", wrap(async (req, res) => {
  const text = String(req.body.text || "").trim();
  if (!text) throw new Error("Say or type a command.");
  const parsed = await ai.parseCommand(text);
  try { return await runCommand(parsed, text, res); } catch (e) { return res.json({ parsed, error: e.message }); }
}));
async function runCommand(parsed, text, res) {
  const a = parsed.action;
  if (a === "create_reminder") {
    if (!parsed.reminder_due_local) return res.json({ parsed, needs: "time" });
    const due = localToUtc(parsed.reminder_due_local);
    const r = db.prepare("INSERT INTO reminders(text,due_at) VALUES(?,?)").run(parsed.reminder_text || text, due.toISOString());
    return res.json({ parsed, reminder: { id: Number(r.lastInsertRowid), text: parsed.reminder_text, due_at: due.toISOString() } });
  }
  if (a === "add_todo") return res.json({ parsed, todo: feat.addTodo({ text: parsed.todo_text || text, dueLocal: parsed.todo_due_local || null, source: "voice" }) });
  if (a === "list_todos") return res.json({ parsed, todos: feat.listTodos("today") });
  if (a === "todays_calls") return res.json({ parsed, calls: feat.callsForDay() });
  if (a === "call_customer") return res.json({ parsed, phones: feat.findPhone(parsed.contact_query) });
  if (a === "list_debtors") return res.json({ parsed, debtors: await feat.debtors() });
  if (a === "sent_report") return res.json({ parsed, report: await feat.sentReport(parsed.period_days > 0 ? parsed.period_days : 28) });
  if (a === "insurance_check") return res.json({ parsed, insurance: await feat.insuranceCheck(parsed.period_days > 0 ? parsed.period_days : 15) });
  if (a === "whatsapp_pending" || a === "email_summary") {
    const want = a === "whatsapp_pending" ? "whatsapp" : "email";
    const tasks = db.prepare("SELECT * FROM tasks WHERE status IN ('pending','failed') ORDER BY id DESC LIMIT 50").all().map(taskView)
      .filter((t) => ((t.message?.channel || t.payload.channel) === "whatsapp") === (want === "whatsapp"));
    return res.json({ parsed, tasks });
  }
  if (a === "unknown") return res.json({ parsed });
  const candidates = proc.matchContacts(parsed.contact_query, { channel: parsed.channel === "email" ? "email" : "any" });
  return res.json({ parsed, candidates });
}
api.post("/command/prepare", wrap(async (req, res) => {
  const taskId = await proc.prepareCommand(req.body.parsed, Number(req.body.contactId));
  res.json(taskView(db.prepare("SELECT * FROM tasks WHERE id=?").get(taskId)));
}));

api.get("/sage/customers", wrap(async (req, res) => res.json(await sage.findCustomers(String(req.query.q || "")))));
api.get("/sage/customers/:ref/invoices", wrap(async (req, res) => res.json((await sage.listInvoices(req.params.ref)).slice(0, 30))));

// settings
api.get("/settings", (req, res) => {
  const mask = (s) => (s ? "••••" + String(s).slice(-4) : "");
  const w = wa.waSettings(); const sg = getSetting("sage", {}) || {};
  const g = getSetting("google_oauth", {}) || {}; const m = getSetting("microsoft_oauth", {}) || {};
  res.json({
    publicUrl: config.publicUrl,
    profile: getSetting("business_profile", {}),
    ai: { model: getSetting("ai_model", ai.DEFAULT_MODEL), models: ai.MODELS, key: mask(getSetting("anthropic_api_key") || config.anthropicApiKey) },
    sage: { url: sg.url || config.sageBridge.url, apiKey: mask(sg.apiKey || config.sageBridge.apiKey), username: sg.username || "", password: mask(sg.password), paths: { ...sage.DEFAULT_SAGE_PATHS, ...(sg.paths || {}) } },
    whatsapp: { phoneNumberId: w.phoneNumberId, token: mask(w.token), verifyToken: w.verifyToken, appSecret: mask(w.appSecret), textTemplate: w.textTemplate, documentTemplate: w.documentTemplate, templateLang: w.templateLang, webhookUrl: `${config.publicUrl}/webhooks/whatsapp` },
    google: { clientId: g.clientId || config.google.clientId, clientSecret: mask(g.clientSecret || config.google.clientSecret), redirect: `${config.publicUrl}/oauth/gmail/callback` },
    microsoft: { clientId: m.clientId || config.microsoft.clientId, clientSecret: mask(m.clientSecret || config.microsoft.clientSecret), tenant: m.tenant || config.microsoft.tenant, redirect: `${config.publicUrl}/oauth/outlook/callback` },
    morningBrief: getSetting("morning_brief_time", "08:30"),
    notifyAll: getSetting("notify_all", true),
  });
});
// Merge, but ignore masked values so secrets aren't overwritten with "••••1234".
function merge(key, body) {
  const cur = getSetting(key, {}) || {};
  for (const [k, v] of Object.entries(body || {})) if (!(typeof v === "string" && v.startsWith("••••"))) cur[k] = v;
  setSetting(key, cur);
}
api.post("/settings/:section", wrap(async (req, res) => {
  const b = req.body || {};
  switch (req.params.section) {
    case "profile": merge("business_profile", b); break;
    case "ai":
      if (b.model) setSetting("ai_model", b.model);
      if (b.key && !b.key.startsWith("••••")) setSetting("anthropic_api_key", b.key.trim());
      break;
    case "sage": merge("sage", b); break;
    case "whatsapp": merge("whatsapp", b); break;
    case "google": merge("google_oauth", b); break;
    case "microsoft": merge("microsoft_oauth", b); break;
    case "general":
      if ("morningBrief" in b) setSetting("morning_brief_time", b.morningBrief || "");
      if ("notifyAll" in b) setSetting("notify_all", !!b.notifyAll);
      break;
    case "password":
      if (!auth.checkPassword(String(b.current || ""))) throw new Error("Current password is wrong.");
      if (String(b.next || "").length < 8) throw new Error("Use at least 8 characters.");
      auth.setPassword(String(b.next)); break;
    default: throw new Error("Unknown section");
  }
  res.json({ ok: true });
}));
api.post("/test/:what", wrap(async (req, res) => {
  if (req.params.what === "sage") return res.json({ result: await sage.testConnection() });
  if (req.params.what === "whatsapp") return res.json({ result: await wa.testConnection() });
  if (req.params.what === "ai") {
    const r = await ai.analyzeMessage({ channel: "Email", fromName: "Test", fromAddr: "test@example.com", subject: "Invoice", body: "Hi, can you send me my last invoice please?" });
    return res.json({ result: `AI is working (${ai.usageSummary().model}). It read a test email as: ${r.category}.` });
  }
  if (req.params.what === "email") { await sched.pollEmailOnce(); return res.json({ result: "Checked all inboxes." }); }
  throw new Error("Unknown test");
}));
api.post("/accounts/imap", wrap(async (req, res) => {
  const b = req.body || {};
  const user = String(b.user || "").trim();
  if (!user || !b.pass) throw new Error("Email address and password are required.");
  const domain = user.split("@")[1] || "";
  const c = {
    user, pass: String(b.pass), displayName: String(b.displayName || ""),
    imapHost: String(b.imapHost || `mail.${domain}`).trim(), imapPort: Number(b.imapPort || 993),
    smtpHost: String(b.smtpHost || b.imapHost || `mail.${domain}`).trim(), smtpPort: Number(b.smtpPort || 465),
    allowSelfSigned: !!b.allowSelfSigned,
  };
  const { testImapSettings } = await import("./connectors/imap.js");
  let box;
  try { box = await testImapSettings(c); }
  catch (e) { throw new Error(`Couldn't connect: ${e.responseText || e.response || e.message}. Check the password and server names.`); }
  const existing = db.prepare("SELECT id FROM accounts WHERE type='imap' AND lower(address)=lower(?)").get(user);
  if (existing) db.prepare("UPDATE accounts SET tokens=?, status='connected', error=NULL WHERE id=?").run(JSON.stringify(c), existing.id);
  else db.prepare("INSERT INTO accounts(type,label,address,tokens,cursor) VALUES('imap','Email',?,?,?)").run(user, JSON.stringify(c), String(box.uidNext - 1));
  log(`Connected mailbox ${user}`);
  res.json({ ok: true, result: `Connected ${user}. New emails from now on will appear in the assistant.` });
}));
api.get("/accounts", (req, res) => res.json(db.prepare("SELECT id,type,label,address,status,error FROM accounts").all()));
api.delete("/accounts/:id", (req, res) => { db.prepare("DELETE FROM accounts WHERE id=?").run(req.params.id); res.json({ ok: true }); });
api.get("/activity", (req, res) => res.json(db.prepare("SELECT * FROM activity ORDER BY id DESC LIMIT 100").all()));

// notifications
api.get("/push/key", (req, res) => res.json({ key: push.vapidPublicKey() }));
api.post("/push/subscribe", (req, res) => { push.saveSubscription(req.body); res.json({ ok: true }); });
api.post("/push/test", wrap(async (req, res) => { await push.notify({ title: "Boss Assistant", body: "Notifications are working ✅" }); res.json({ ok: true }); }));

// Try the assistant without connecting anything: pretend a message arrived.
api.post("/simulate", wrap(async (req, res) => {
  const b = req.body;
  const id = await proc.handleIncoming(null, b.channel || "whatsapp", {
    externalId: `sim-${Date.now()}`, fromName: b.fromName || "Test Customer", fromAddr: b.fromAddr || "353870000000",
    subject: b.subject || "", body: b.body || "", receivedAt: new Date().toISOString(),
  });
  res.json({ ok: true, messageId: id });
}));


// ---------- native app tiles ----------
api.get("/home", (req, res) => res.json(feat.homeCounts()));
api.get("/todos", (req, res) => res.json(feat.listTodos(String(req.query.filter || "today"))));
api.post("/todos", wrap(async (req, res) => res.json(feat.addTodo({ ...req.body, source: req.body.source || "manual" }))));
api.patch("/todos/:id", wrap(async (req, res) => res.json(feat.updateTodo(Number(req.params.id), req.body || {}))));
api.delete("/todos/:id", (req, res) => { db.prepare("DELETE FROM todos WHERE id=?").run(Number(req.params.id)); res.json({ ok: true }); });
api.post("/reminders/:id/done", (req, res) => { db.prepare("UPDATE reminders SET status='done' WHERE id=?").run(Number(req.params.id)); res.json({ ok: true }); });
api.post("/reminders/:id/snooze", wrap(async (req, res) => {
  const mins = Math.max(5, Number(req.body.minutes || 60));
  db.prepare("UPDATE reminders SET status='scheduled', due_at=? WHERE id=?").run(new Date(Date.now() + mins * 60000).toISOString(), Number(req.params.id));
  res.json({ ok: true });
}));
api.get("/routes", (req, res) => res.json(feat.listRoutes()));
api.put("/routes", wrap(async (req, res) => res.json(feat.saveRoutes(req.body))));
api.get("/calls", wrap(async (req, res) => res.json(feat.callsForDay(req.query.date ? String(req.query.date) : undefined))));
api.post("/calls/:id", wrap(async (req, res) => res.json(feat.logCall(String(req.params.id), req.body || {}))));
api.get("/debtors", wrap(async (req, res) => res.json(await feat.debtors())));
api.post("/debtors/request", wrap(async (req, res) => {
  const d = req.body || {};
  if (!d.ref && !d.name) throw new Error("Pick a customer.");
  const contact = feat.contactForDebtor(d);
  const channel = req.body.channel === "email" ? "email" : (contact.whatsapp ? "whatsapp" : "email");
  const parsed = { action: "send_payment_request", channel, amount: d.balance ?? null, message_text: feat.paymentMessage(contact.name, d.balance) };
  const taskId = await proc.prepareCommand(parsed, contact.id);
  res.json(taskView(db.prepare("SELECT * FROM tasks WHERE id=?").get(taskId)));
}));
api.get("/reports/sent", wrap(async (req, res) => res.json(await feat.sentReport(Math.min(120, Math.max(1, Number(req.query.days || 28)))))));
api.get("/insurance", wrap(async (req, res) => res.json(await feat.insuranceCheck(Math.min(60, Math.max(1, Number(req.query.days || 15)))))));
api.get("/phones", (req, res) => res.json(feat.findPhone(String(req.query.q || ""))));

app.use("/api", api);
app.use(express.static(pub, { index: "index.html", setHeaders: (res, p) => { if (p.endsWith("sw.js")) res.setHeader("Cache-Control", "no-cache"); } }));
app.get(/^\/(?!api|webhooks|oauth).*/, (req, res) => res.sendFile(path.join(pub, "index.html")));

app.listen(config.port, () => {
  console.log(`Boss Assistant running on port ${config.port} — open ${config.publicUrl}`);
  sched.startScheduler();
});
