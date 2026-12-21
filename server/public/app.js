// Boss Assistant dashboard. Works on PC and installs as an app on Android (Chrome > "Install app").
const $ = (s, el = document) => el.querySelector(s);
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const CH = { gmail: "Gmail", outlook: "Outlook", imap: "Email", whatsapp: "WhatsApp", email: "Email" };
const state = { overview: null, view: "home", focusTask: null };

async function api(path, opts = {}) {
  const res = await fetch("/api" + path, {
    method: opts.method || (opts.body ? "POST" : "GET"),
    headers: opts.body ? { "Content-Type": "application/json" } : {},
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    credentials: "same-origin",
  });
  const data = await res.json().catch(() => ({}));
  if (res.status === 401 && path !== "/session") { renderLogin(); throw new Error("Please log in."); }
  if (!res.ok) throw new Error(data.error || `Error ${res.status}`);
  return data;
}
function toast(msg, ms = 3000) {
  const t = $("#toast"); t.textContent = msg; t.classList.add("show");
  clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove("show"), ms);
}
function when(iso) {
  if (!iso) return "";
  const d = new Date(iso), now = new Date();
  const sameDay = d.toDateString() === now.toDateString();
  return sameDay ? d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : d.toLocaleString([], { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}
async function busy(btn, fn) {
  const label = btn.textContent; btn.disabled = true; btn.textContent = "Working…";
  try { return await fn(); } catch (e) { toast(e.message, 5000); } finally { btn.disabled = false; btn.textContent = label; }
}

// ---------------- login ----------------
async function start() {
  if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(() => {});
  const s = await api("/session");
  if (!s.authed) return renderLogin(s.needsSetup);
  renderShell();
  window.addEventListener("hashchange", route);
  route();
  setInterval(() => { if (state.view === "home" && !document.querySelector(".sheet-bg") && !document.activeElement?.matches("textarea,input")) refresh(); }, 30000);
}
function renderLogin(setup) {
  $("#app").innerHTML = `<div class="login card">
    <h2>👋 Boss Assistant</h2>
    <p class="muted">${setup ? "First time here. Choose a password for the assistant." : "Enter your password."}</p>
    <form id="lf"><input type="password" id="pw" placeholder="Password" autocomplete="${setup ? "new-password" : "current-password"}" required minlength="${setup ? 8 : 1}">
    <div style="height:10px"></div><button class="btn primary" style="width:100%">${setup ? "Save password" : "Log in"}</button></form></div>`;
  $("#lf").onsubmit = async (e) => {
    e.preventDefault();
    try { await api(setup ? "/setup" : "/login", { body: { password: $("#pw").value } }); location.reload(); } catch (err) { toast(err.message); }
  };
}

// ---------------- layout ----------------
const NAV = [
  ["home", "✅", "To do"], ["inbox", "📥", "Inbox"], ["contacts", "👥", "Contacts"], ["reminders", "⏰", "Reminders"], ["settings", "⚙️", "Settings"],
];
function renderShell() {
  const links = NAV.map(([k, ic, l]) => `<a href="#${k}" data-v="${k}"><span class="ic">${ic}</span><span>${l}<span class="badge" data-badge="${k}" hidden></span></span></a>`).join("");
  $("#app").innerHTML = `<header class="top"><h1>Boss Assistant</h1><span class="pill" id="status">…</span></header>
    <div class="layout"><nav class="side">${links}</nav><main id="main"></main></div>
    <nav class="bottom">${links}</nav>
    <button class="fab" id="mic" title="Voice command" aria-label="Voice command">🎤</button>`;
  $("#mic").onclick = () => openVoice();
}
function setActive() {
  document.querySelectorAll("nav a").forEach((a) => a.classList.toggle("active", a.dataset.v === state.view));
}
function route() {
  const h = location.hash.slice(1);
  if (h.startsWith("task-")) { state.view = "home"; state.focusTask = Number(h.slice(5)); }
  else if (h === "voice") { state.view = "home"; setTimeout(openVoice, 300); }
  else state.view = (h.split("?")[0] || "home");
  const q = new URLSearchParams(h.split("?")[1] || "");
  if (q.get("connected")) toast(`Connected ${q.get("connected")} ✅`, 5000);
  if (q.get("error")) toast(q.get("error"), 8000);
  setActive();
  ({ home: viewHome, inbox: viewInbox, contacts: viewContacts, reminders: viewReminders, settings: viewSettings }[state.view] || viewHome)();
}
async function refresh() {
  state.overview = await api("/overview");
  const o = state.overview;
  const pending = o.tasks.filter((t) => t.status === "pending").length;
  document.querySelectorAll('[data-badge="home"]').forEach((b) => { b.hidden = !pending; b.textContent = pending; });
  const problems = o.accounts.filter((a) => a.status === "error").length + (o.connections.ai ? 0 : 1);
  $("#status").textContent = problems ? "⚠️ Check settings" : `${pending} waiting`;
  if (state.view === "home") renderHome();
}

// ---------------- To do (approval queue) ----------------
async function viewHome() {
  $("#main").innerHTML = `<p class="muted">Loading…</p>`;
  await refresh();
}
function renderHome() {
  const o = state.overview;
  const setupMissing = [];
  if (!o.accounts.some((a) => a.type === "gmail" || a.type === "outlook")) setupMissing.push("email");
  if (!o.connections.whatsapp) setupMissing.push("WhatsApp");
  if (!o.connections.sage) setupMissing.push("Sage");
  if (!o.connections.ai) setupMissing.push("the AI key");
  const tasks = o.tasks;
  $("#main").innerHTML = `
    ${setupMissing.length ? `<div class="card"><b>Finish setting up:</b> connect ${setupMissing.join(", ")}. <a href="#settings">Open settings →</a></div>` : ""}
    <div class="row between"><h2>Waiting for you</h2><button class="btn small" id="hist">History</button></div>
    ${tasks.length ? "" : `<div class="empty">🎉 Nothing waiting.<br><span class="small">New requests, reply drafts and reminders will show up here.</span></div>`}
    <div id="tasks"></div>
    ${o.reminders.length ? `<h2>Coming up</h2>${o.reminders.slice(0, 5).map((r) => `<div class="card row between"><span>⏰ ${esc(r.text)}</span><span class="muted">${when(r.due_at)}</span></div>`).join("")}` : ""}`;
  const box = $("#tasks");
  for (const t of tasks) box.appendChild(taskCard(t));
  $("#hist").onclick = viewHistory;
  if (state.focusTask) {
    const el = document.getElementById(`t${state.focusTask}`);
    if (el) { el.classList.add("highlight"); el.scrollIntoView({ behavior: "smooth", block: "center" }); }
    state.focusTask = null;
  }
}

function taskCard(t, { inSheet = false, onDone } = {}) {
  const el = document.createElement("div");
  el.className = "card"; el.id = `t${t.id}`;
  const p = t.payload || {}; const m = t.message;
  const channel = p.channel || m?.channel;
  const draft = p.draft ?? p.text ?? "";
  const files = p.files || [];
  const canDraft = ["gmail", "outlook", "imap", "email"].includes(channel);
  const title = t.kind === "reminder" ? `⏰ ${esc(t.title)}` : esc(t.title);
  el.innerHTML = `
    <div class="row between"><h3>${title}</h3><span class="row">${channel ? `<span class="chip ${channel}">${CH[channel] || channel}</span>` : ""}${m?.analysis?.urgency === "high" ? `<span class="chip high">Urgent</span>` : ""}</span></div>
    ${p.summary ? `<div class="muted">${esc(p.summary)}</div>` : ""}
    ${m ? `<details style="margin-top:6px"><summary class="small">${esc(m.from_name || m.from_addr)} · ${when(m.received_at)}${m.subject ? " · " + esc(m.subject) : ""}</summary><div class="quote">${esc(m.body)}</div></details>` : ""}
    ${t.status === "failed" ? `<div class="error">Last try failed: ${esc(t.result)}</div>` : ""}
    ${p.error ? `<div class="row"><span class="error grow">${esc(p.error)}</span>${p.document ? `<button class="btn small" data-a="retry">Try again</button>` : ""}</div>` : ""}
    ${p.needsCustomer ? `<div class="pick"></div>` : ""}
    ${files.length ? `<div class="files">${files.map((f) => `<a href="/api/files/${f.fileId}" target="_blank">📄 ${esc(f.label || f.name)}</a>`).join("")}</div>` : ""}
    ${t.kind === "reminder" ? `<div class="row" style="margin-top:10px"><button class="btn primary" data-a="done">Done</button><button class="btn" data-a="snooze">Remind me in 1 hour</button></div>` : `
    <label>${channel === "whatsapp" ? "WhatsApp message" : "Reply"} ${t.contact ? `to ${esc(t.contact.name)}` : ""}</label>
    <textarea class="draft">${esc(draft)}</textarea>
    <div class="row" style="margin-top:6px"><input class="instr grow" placeholder="Change it… e.g. 'make it shorter' or 'say we deliver Friday'"><button class="btn small" data-a="redraft">Rewrite</button></div>
    <div class="row" style="margin-top:10px">
      <button class="btn primary" data-a="send" ${p.needsCustomer && t.kind !== "reply" ? "disabled" : ""}>Send${files.length ? ` with ${files.length} file${files.length > 1 ? "s" : ""}` : ""}</button>
      ${canDraft ? `<button class="btn" data-a="draft">Save as draft</button>` : ""}
      ${files.length ? `<a class="btn" href="/api/files/${files[0].fileId}?download=1" style="text-decoration:none">Download</a>` : ""}
      <button class="btn danger" data-a="dismiss">Dismiss</button>
    </div>`}`;
  if (p.needsCustomer) renderCustomerPicker($(".pick", el), t, onDone);
  el.addEventListener("click", async (e) => {
    const b = e.target.closest("button[data-a]"); if (!b) return;
    const a = b.dataset.a;
    const text = $(".draft", el)?.value;
    if (a === "send") {
      const to = channel === "whatsapp" ? (t.contact?.name || m?.from_name || m?.from_addr) : (m?.from_addr || t.contact?.email);
      if (!confirm(`Send this ${CH[channel] || ""} message to ${to}?`)) return;
      await busy(b, async () => { const r = await api(`/tasks/${t.id}/approve`, { body: { text } }); toast(r.result || "Sent ✅"); onDone ? onDone() : refresh(); });
    } else if (a === "draft") {
      await busy(b, async () => { const r = await api(`/tasks/${t.id}/approve`, { body: { text, draftOnly: true } }); toast(r.result); onDone ? onDone() : refresh(); });
    } else if (a === "dismiss" || a === "done") {
      await busy(b, async () => { await api(`/tasks/${t.id}/status`, { body: { status: a === "done" ? "done" : "dismissed" } }); onDone ? onDone() : refresh(); });
    } else if (a === "snooze") {
      await busy(b, async () => { await api(`/tasks/${t.id}/snooze`, { body: { minutes: 60 } }); toast("I'll remind you in an hour."); refresh(); });
    } else if (a === "retry") {
      await busy(b, async () => { const nt = await api(`/tasks/${t.id}/retry`, { body: {} }); el.replaceWith(taskCard(nt, { inSheet, onDone })); });
    } else if (a === "redraft") {
      const instruction = $(".instr", el).value.trim(); if (!instruction) return toast("Type how to change it first.");
      await busy(b, async () => { const r = await api(`/tasks/${t.id}/redraft`, { body: { instruction, current: text } }); $(".draft", el).value = r.draft_reply; $(".instr", el).value = ""; });
    }
  });
  return el;
}

function renderCustomerPicker(box, t, onDone) {
  const p = t.payload;
  box.innerHTML = `<label>Which Sage customer is this?</label>
    <div class="cands">${(p.candidates || []).map((c) => `<button class="btn small" data-ref="${esc(c.ref)}" data-name="${esc(c.name)}">${esc(c.name)} <span class="muted">(${esc(c.ref)})</span></button>`).join(" ")}</div>
    <div class="row" style="margin-top:6px"><input class="grow q" placeholder="Search Sage customers"><button class="btn small" data-s>Search</button></div>`;
  box.addEventListener("click", async (e) => {
    if (e.target.closest("[data-s]")) {
      const q = $(".q", box).value.trim(); if (!q) return;
      try {
        const list = await api(`/sage/customers?q=${encodeURIComponent(q)}`);
        $(".cands", box).innerHTML = list.length ? list.slice(0, 10).map((c) => `<button class="btn small" data-ref="${esc(c.ref)}" data-name="${esc(c.name)}">${esc(c.name)} <span class="muted">(${esc(c.ref)})</span></button>`).join(" ") : `<span class="muted">No match.</span>`;
      } catch (err) { toast(err.message); }
      return;
    }
    const b = e.target.closest("[data-ref]"); if (!b) return;
    await busy(b, async () => {
      const nt = await api(`/tasks/${t.id}/customer`, { body: { ref: b.dataset.ref, name: b.dataset.name } });
      const card = box.closest(".card"); card.replaceWith(taskCard(nt, { onDone }));
      toast("Got it from Sage ✅");
    });
  });
}

async function viewHistory() {
  const list = await api("/tasks?status=history");
  $("#main").innerHTML = `<div class="row between"><h2>History</h2><a class="btn small" href="#home">Back</a></div>
    ${list.map((t) => `<div class="card"><div class="row between"><b>${esc(t.title)}</b><span class="chip ${t.status === "failed" ? "err" : "ok"}">${esc(t.status)}</span></div><div class="muted small">${when(t.updated_at + "Z")} ${t.result ? "· " + esc(t.result) : ""}</div></div>`).join("") || `<div class="empty">Nothing yet.</div>`}`;
}

// ---------------- Inbox ----------------
async function viewInbox() {
  $("#main").innerHTML = `<h2>Inbox</h2><p class="muted">Everything the assistant has read, newest first.</p><div id="msgs">Loading…</div>`;
  const msgs = await api("/messages");
  $("#msgs").innerHTML = msgs.map((m) => `<div class="card">
      <div class="row between"><b>${esc(m.from_name || m.from_addr)}</b><span class="row"><span class="chip ${m.channel}">${CH[m.channel]}</span><span class="muted small">${when(m.received_at)}</span></span></div>
      ${m.subject ? `<div>${esc(m.subject)}</div>` : ""}
      <div class="muted">${esc(m.analysis?.summary || m.body)}</div>
    </div>`).join("") || `<div class="empty">No messages yet.</div>`;
}

// ---------------- Contacts ----------------
async function viewContacts() {
  $("#main").innerHTML = `<div class="row between"><h2>Contacts</h2><button class="btn small primary" id="add">+ Add</button></div>
    <p class="muted">Nicknames help voice commands. For example, add "Tulu bhai" as a nickname.</p>
    <input id="cs" placeholder="Search contacts"><div style="height:10px"></div><div id="cl">Loading…</div>`;
  const list = await api("/contacts");
  const draw = (q = "") => {
    const ql = q.toLowerCase();
    $("#cl").innerHTML = list.filter((c) => !ql || `${c.name} ${c.aliases} ${c.whatsapp} ${c.email}`.toLowerCase().includes(ql)).map((c) => `
      <div class="card row between" data-id="${c.id}" style="cursor:pointer">
        <div><b>${esc(c.name)}</b>${c.aliases ? ` <span class="muted">(${esc(c.aliases)})</span>` : ""}
        <div class="muted small">${c.whatsapp ? "📱 +" + esc(c.whatsapp) + " " : ""}${c.email ? "✉️ " + esc(c.email) + " " : ""}${c.sage_ref ? "📒 Sage " + esc(c.sage_ref) : ""}</div></div><span>›</span></div>`).join("") || `<div class="empty">No contacts yet. People who message you are added automatically.</div>`;
  };
  draw();
  $("#cs").oninput = (e) => draw(e.target.value);
  $("#add").onclick = () => editContact({});
  $("#cl").onclick = (e) => { const c = e.target.closest("[data-id]"); if (c) editContact(list.find((x) => x.id == c.dataset.id)); };
}
function editContact(c) {
  const s = sheet(`<h2>${c.id ? "Edit contact" : "New contact"}</h2>
    <label>Name</label><input id="n" value="${esc(c.name)}">
    <label>Nicknames (comma separated)</label><input id="al" value="${esc(c.aliases)}" placeholder="Tulu bhai, Tulu">
    <label>WhatsApp number</label><input id="wa" value="${esc(c.whatsapp ? "+" + c.whatsapp : "")}" placeholder="+353 87 123 4567" inputmode="tel">
    <label>Email</label><input id="em" value="${esc(c.email)}" inputmode="email">
    <label>Sage account ref</label><input id="sr" value="${esc(c.sage_ref)}">
    <label>Notes</label><input id="no" value="${esc(c.notes)}">
    <div class="row" style="margin-top:14px"><button class="btn primary" id="sv">Save</button>${c.id ? `<button class="btn danger" id="del">Delete</button>` : ""}<button class="btn" id="cx">Cancel</button></div>`);
  $("#cx", s.el).onclick = s.close;
  $("#sv", s.el).onclick = async () => {
    try {
      await api("/contacts", { body: { id: c.id, name: $("#n", s.el).value, aliases: $("#al", s.el).value, whatsapp: $("#wa", s.el).value, email: $("#em", s.el).value, sage_ref: $("#sr", s.el).value, notes: $("#no", s.el).value } });
      s.close(); viewContacts();
    } catch (e) { toast(e.message); }
  };
  if (c.id) $("#del", s.el).onclick = async () => { if (confirm("Delete this contact?")) { await api(`/contacts/${c.id}`, { method: "DELETE" }); s.close(); viewContacts(); } };
}

// ---------------- Reminders ----------------
async function viewReminders() {
  const now = new Date(Date.now() + 3600000); now.setMinutes(0);
  const local = new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  $("#main").innerHTML = `<h2>Reminders</h2>
    <div class="card"><p class="muted" style="margin-top:0">Tip: tap 🎤 and say "remind me to call the bank on Friday at 10".</p>
      <label>What</label><input id="rt" placeholder="Call the bank about the loan">
      <label>When</label><input id="rd" type="datetime-local" value="${local}">
      <div style="height:10px"></div><button class="btn primary" id="radd">Add reminder</button></div>
    <div id="rl">Loading…</div>`;
  $("#radd").onclick = async () => {
    try { await api("/reminders", { body: { text: $("#rt").value, due_at: new Date($("#rd").value).toISOString() } }); toast("Reminder saved ⏰"); viewReminders(); } catch (e) { toast(e.message); }
  };
  const list = await api("/reminders");
  $("#rl").innerHTML = list.map((r) => `<div class="card row between"><div><b>${esc(r.text)}</b><div class="muted small">${when(r.due_at)}${r.status === "fired" ? " · due" : ""}</div></div><button class="btn small danger" data-del="${r.id}">Remove</button></div>`).join("") || `<div class="empty">No reminders.</div>`;
  $("#rl").onclick = async (e) => { const b = e.target.closest("[data-del]"); if (b) { await api(`/reminders/${b.dataset.del}`, { method: "DELETE" }); viewReminders(); } };
}

// ---------------- Voice commands ----------------
function sheet(html) {
  const bg = document.createElement("div"); bg.className = "sheet-bg";
  bg.innerHTML = `<div class="sheet">${html}</div>`;
  document.body.appendChild(bg);
  const close = () => bg.remove();
  bg.addEventListener("click", (e) => { if (e.target === bg) close(); });
  return { el: $(".sheet", bg), close };
}

function openVoice() {
  const s = sheet(`<h2>🎤 What should I do?</h2>
    <p class="muted">Examples: "send last invoice to Tulu bhai", "send our order link to Rahim", "remind me to pay VAT on the 20th".</p>
    <div class="row"><input id="vt" class="grow" placeholder="Speak or type a command"><button class="btn primary" id="vgo">Go</button></div>
    <div class="row" style="margin-top:10px"><button class="btn" id="vmic">🎤 Speak again</button><button class="btn" id="vcx">Close</button></div>
    <div id="vout" style="margin-top:14px"></div>`);
  const input = $("#vt", s.el);
  $("#vcx", s.el).onclick = s.close;
  const go = () => runCommand(input.value, s);
  $("#vgo", s.el).onclick = go;
  input.onkeydown = (e) => { if (e.key === "Enter") go(); };
  $("#vmic", s.el).onclick = () => listen(input, go);
  listen(input, go);
}

function listen(input, done) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) { input.focus(); toast("Voice isn't supported in this browser. Type instead, or use Chrome."); return; }
  const rec = new SR();
  rec.lang = "en-IE"; rec.interimResults = true; rec.maxAlternatives = 1;
  const fab = $("#mic"); fab.classList.add("listening");
  rec.onresult = (e) => { input.value = Array.from(e.results).map((r) => r[0].transcript).join(" "); };
  rec.onerror = (e) => { if (e.error !== "no-speech") toast(`Mic: ${e.error}`); };
  rec.onend = () => { fab.classList.remove("listening"); if (input.value.trim()) done(); };
  try { rec.start(); } catch { fab.classList.remove("listening"); }
}

async function runCommand(text, s) {
  const out = $("#vout", s.el);
  if (!text.trim()) return;
  out.innerHTML = `<p class="muted">Thinking…</p>`;
  try {
    const r = await api("/command", { body: { text } });
    const p = r.parsed;
    if (r.reminder) { out.innerHTML = `<div class="card">⏰ Reminder set: <b>${esc(r.reminder.text)}</b><br><span class="muted">${when(r.reminder.due_at)}</span></div>`; return; }
    if (r.needs === "time") { out.innerHTML = `<div class="card">When should I remind you? Say it again with a day or time.</div>`; return; }
    if (p.action === "unknown") { out.innerHTML = `<div class="card">${esc(p.reply_to_boss || "Sorry, I didn't get that.")}</div>`; return; }
    const cands = r.candidates || [];
    out.innerHTML = `<div class="card"><div>${esc(p.reply_to_boss)}</div>
      <label>Who is "${esc(p.contact_query)}"? Tap to choose:</label>
      ${cands.map((c) => `<button class="btn contact-btn" data-c="${c.id}"><span><b>${esc(c.name)}</b>${c.aliases ? ` <span class="muted">(${esc(c.aliases)})</span>` : ""}</span><span class="muted small">${c.whatsapp ? "📱 +" + esc(c.whatsapp) : "✉️ " + esc(c.email)}</span></button>`).join("") || `<p class="muted">No saved contact matches "${esc(p.contact_query)}".</p>`}
      <div class="row" style="margin-top:6px"><input id="cq" class="grow" placeholder="Search contacts"><button class="btn small" id="cqs">Search</button></div></div>`;
    $("#cqs", out).onclick = async () => {
      const q = $("#cq", out).value.toLowerCase(); const all = await api("/contacts");
      const m = all.filter((c) => `${c.name} ${c.aliases}`.toLowerCase().includes(q)).slice(0, 8);
      $("#cq", out).insertAdjacentHTML("afterend", "");
      out.querySelectorAll(".contact-btn").forEach((b) => b.remove());
      $("#cq", out).closest(".row").insertAdjacentHTML("beforebegin", m.map((c) => `<button class="btn contact-btn" data-c="${c.id}"><span><b>${esc(c.name)}</b></span><span class="muted small">${c.whatsapp ? "📱 +" + esc(c.whatsapp) : "✉️ " + esc(c.email || "")}</span></button>`).join(""));
    };
    out.onclick = async (e) => {
      const b = e.target.closest("[data-c]"); if (!b) return;
      out.innerHTML = `<p class="muted">Getting it ready…</p>`;
      try {
        const task = await api("/command/prepare", { body: { parsed: p, contactId: Number(b.dataset.c) } });
        out.innerHTML = ""; out.onclick = null;
        out.appendChild(taskCard(task, { inSheet: true, onDone: () => { s.close(); refresh(); } }));
      } catch (err) { out.innerHTML = `<div class="error">${esc(err.message)}</div>`; }
    };
  } catch (e) { out.innerHTML = `<div class="error">${esc(e.message)}</div>`; }
}

// ---------------- Settings ----------------
async function viewSettings() {
  $("#main").innerHTML = `<h2>Settings</h2><div id="st">Loading…</div>`;
  const [s, o] = await Promise.all([api("/settings"), api("/overview")]);
  const acc = o.accounts;
  const accRow = (a) => `<div class="row between" style="margin:6px 0"><span>${a.type === "gmail" ? "📧" : a.type === "imap" ? "✉️" : "📨"} ${esc(a.address)} <span class="chip ${a.status === "error" ? "err" : "ok"}">${a.status === "error" ? "problem" : "connected"}</span>${a.error ? `<div class="error small">${esc(a.error)}</div>` : ""}</span><button class="btn small danger" data-rm="${a.id}">Remove</button></div>`;
  const u = o.usage;
  $("#st").innerHTML = `
  <div class="card"><h3>📧 Email</h3>
    ${acc.filter((a) => a.type !== "whatsapp").map(accRow).join("") || `<p class="muted">No email connected yet.</p>`}
    <div class="row"><a class="btn primary" href="/oauth/gmail/start" ${s.google.clientId ? "" : "aria-disabled=true"}>+ Connect Gmail</a><a class="btn primary" href="/oauth/outlook/start">+ Connect Outlook</a><button class="btn" data-test="email">Check now</button></div>
    <details style="margin-top:10px" ${acc.length ? "" : "open"}><summary>+ Add other mailbox (e.g. @yourcompany.ie)</summary>
      <p class="muted small">For mailboxes on your web host's mail server. Your host's help pages list the "IMAP" and "SMTP" settings.</p>
      <label>Email address</label><input id="im_user" placeholder="name@yourcompany.ie" autocomplete="off">
      <label>Password</label><input id="im_pass" type="password" autocomplete="new-password">
      <label>Name shown to customers</label><input id="im_name" placeholder="Name – Your Company">
      <label>Incoming (IMAP) server</label><input id="im_host" placeholder="mail.yourcompany.ie">
      <label>IMAP port</label><input id="im_port" value="993" inputmode="numeric">
      <label>Outgoing (SMTP) server</label><input id="im_shost" placeholder="mail.yourcompany.ie">
      <label>SMTP port</label><input id="im_sport" value="465" inputmode="numeric">
      <label><input type="checkbox" id="im_ss" style="width:auto"> Server uses its own security certificate (only if connecting fails with a certificate error)</label>
      <div style="height:8px"></div><button class="btn primary" id="im_go">Test and connect</button></details>
    <details><summary>One-time setup for Gmail sign-in</summary>
      <ol class="steps"><li>Go to <a href="https://console.cloud.google.com/apis/credentials" target="_blank">Google Cloud › Credentials</a>, create a project, enable the <b>Gmail API</b>.</li>
      <li>Create an <b>OAuth client ID</b> (type: Web application). Add this redirect URL:<br><code>${esc(s.google.redirect)}</code></li>
      <li>Paste the Client ID and secret here.</li></ol>
      <label>Client ID</label><input data-k="google.clientId" value="${esc(s.google.clientId)}"><label>Client secret</label><input data-k="google.clientSecret" value="${esc(s.google.clientSecret)}">
      <div style="height:8px"></div><button class="btn" data-save="google">Save</button></details>
    <details><summary>One-time setup for Outlook sign-in</summary>
      <ol class="steps"><li>Go to <a href="https://entra.microsoft.com/#view/Microsoft_AAD_RegisteredApps/ApplicationsListBlade" target="_blank">Microsoft Entra › App registrations</a> › New registration (any account type).</li>
      <li>Add a <b>Web</b> redirect URL: <code>${esc(s.microsoft.redirect)}</code></li>
      <li>Certificates &amp; secrets › New client secret. Paste the Application (client) ID and the secret value here.</li></ol>
      <label>Client ID</label><input data-k="microsoft.clientId" value="${esc(s.microsoft.clientId)}"><label>Client secret</label><input data-k="microsoft.clientSecret" value="${esc(s.microsoft.clientSecret)}">
      <label>Tenant (leave "common" unless told otherwise)</label><input data-k="microsoft.tenant" value="${esc(s.microsoft.tenant)}">
      <div style="height:8px"></div><button class="btn" data-save="microsoft">Save</button></details>
  </div>

  <div class="card"><h3>💬 WhatsApp <span class="chip ${o.connections.whatsapp ? "ok" : ""}">${o.connections.whatsapp ? "connected" : "not connected"}</span></h3>
    <p class="muted small">Uses the official WhatsApp Business Platform. With "coexistence" your number keeps working in the WhatsApp Business app on your phone.</p>
    <details ${o.connections.whatsapp ? "" : "open"}><summary>Connection details</summary>
      <ol class="steps"><li>In <a href="https://business.facebook.com/" target="_blank">Meta Business</a> › WhatsApp Manager, add your business number (choose to keep using the WhatsApp Business app).</li>
      <li>In <a href="https://developers.facebook.com/apps" target="_blank">Meta for Developers</a> › your app › WhatsApp › Configuration, set the webhook URL to<br><code>${esc(s.whatsapp.webhookUrl)}</code><br>and the verify token below. Subscribe to <b>messages</b>.</li>
      <li>Create a permanent access token (System User) and paste it with the Phone number ID.</li></ol>
      <label>Phone number ID</label><input data-k="whatsapp.phoneNumberId" value="${esc(s.whatsapp.phoneNumberId)}">
      <label>Access token</label><input data-k="whatsapp.token" value="${esc(s.whatsapp.token)}">
      <label>Webhook verify token (make up any word)</label><input data-k="whatsapp.verifyToken" value="${esc(s.whatsapp.verifyToken)}">
      <label>App secret (for security)</label><input data-k="whatsapp.appSecret" value="${esc(s.whatsapp.appSecret)}">
      <label>Template for messages after 24h (optional)</label><input data-k="whatsapp.textTemplate" value="${esc(s.whatsapp.textTemplate)}" placeholder="e.g. general_update">
      <label>Template for documents after 24h (optional)</label><input data-k="whatsapp.documentTemplate" value="${esc(s.whatsapp.documentTemplate)}" placeholder="e.g. invoice_document">
      <label>Template language code</label><input data-k="whatsapp.templateLang" value="${esc(s.whatsapp.templateLang)}">
      <div class="row" style="margin-top:8px"><button class="btn" data-save="whatsapp">Save</button><button class="btn" data-test="whatsapp">Test</button></div></details>
  </div>

  <div class="card"><h3>📒 Sage <span class="chip ${o.connections.sage ? "ok" : ""}">${o.connections.sage ? "set" : "not set"}</span></h3>
    <p class="muted small">Invoices and statements come from your sales dashboard, which reads Sage 50. Give the assistant its own login on that dashboard.</p>
    <label>Sales dashboard address</label><input data-k="sage.url" value="${esc(s.sage.url)}" placeholder="http://192.168.1.50:8000">
    <label>Assistant's username on the dashboard</label><input data-k="sage.username" value="${esc(s.sage.username)}" autocomplete="off">
    <label>Assistant's password on the dashboard</label><input data-k="sage.password" type="password" value="${esc(s.sage.password)}" autocomplete="new-password">
    <label>X-API-Key (optional)</label><input data-k="sage.apiKey" value="${esc(s.sage.apiKey)}">
    <details><summary>Advanced: dashboard page addresses</summary>
      ${Object.entries(s.sage.paths).map(([k, v]) => `<label>${esc(k)}</label><input data-k="sage.paths.${k}" value="${esc(v)}">`).join("")}</details>
    <div class="row" style="margin-top:8px"><button class="btn" data-save="sage">Save</button><button class="btn" data-test="sage">Test</button></div>
  </div>

  <div class="card"><h3>🧠 AI</h3>
    <div class="grid2"><div><div class="muted small">This month</div><div class="stat">$${u.month.cost.toFixed(2)}</div></div><div><div class="muted small">Today</div><div class="stat">$${u.today.cost.toFixed(2)}</div></div></div>
    <label>Quality</label><select data-k="ai.model">${Object.entries(s.ai.models).map(([id, m]) => `<option value="${id}" ${id === s.ai.model ? "selected" : ""}>${esc(m.label)}</option>`).join("")}</select>
    <label>Claude API key (from <a href="https://console.anthropic.com/settings/keys" target="_blank">console.anthropic.com</a>)</label><input data-k="ai.key" value="${esc(s.ai.key)}" placeholder="sk-ant-…">
    <div class="row" style="margin-top:8px"><button class="btn" data-save="ai">Save</button><button class="btn" data-test="ai">Test</button></div>
  </div>

  <div class="card"><h3>🏢 Business</h3>
    <label>Business name</label><input data-k="profile.name" value="${esc(s.profile.name || "BD Trading")}">
    <label>Your name</label><input data-k="profile.ownerName" value="${esc(s.profile.ownerName)}">
    <label>Online order link</label><input data-k="profile.orderLink" value="${esc(s.profile.orderLink)}" placeholder="https://…">
    <label>Sign-off for replies</label><textarea data-k="profile.signOff" style="min-height:70px">${esc(s.profile.signOff || "Kind regards,")}</textarea>
    <label>About the business (helps the AI write better replies)</label><textarea data-k="profile.about" style="min-height:70px" placeholder="Wholesale grocery supplier in Dublin…">${esc(s.profile.about)}</textarea>
    <label>Tone</label><input data-k="profile.tone" value="${esc(s.profile.tone)}" placeholder="Friendly, short, professional">
    <div style="height:8px"></div><button class="btn" data-save="profile">Save</button>
  </div>

  <div class="card"><h3>🔔 Notifications</h3>
    <p class="muted small">Turn on notifications on each phone or PC you use.</p>
    <div class="row"><button class="btn primary" id="pushon">Turn on notifications here</button><button class="btn" id="pushtest">Send test</button></div>
    <label>Morning summary time (blank = off)</label><input data-k="general.morningBrief" type="time" value="${esc(s.morningBrief)}">
    <label><input type="checkbox" data-k="general.notifyAll" ${s.notifyAll ? "checked" : ""} style="width:auto"> Also notify me about messages that don't need a reply</label>
    <button class="btn" data-save="general">Save</button>
  </div>

  <div class="card"><h3>📱 Install on your phone</h3>
    <ol class="steps"><li>On your Android phone, open <b>Chrome</b> and go to <code>${esc(s.publicUrl)}</code></li><li>Tap the ⋮ menu › <b>Install app</b> (or "Add to Home screen").</li><li>Open it from the home screen, log in, and tap <b>Turn on notifications here</b>.</li></ol>
  </div>

  <div class="card"><h3>🔒 Password</h3>
    <label>Current password</label><input type="password" id="pc"><label>New password</label><input type="password" id="pn">
    <div class="row" style="margin-top:8px"><button class="btn" id="pwsave">Change password</button><button class="btn danger" id="logout">Log out</button></div>
  </div>

  <div class="card"><h3>🧪 Try it without connecting anything</h3>
    <p class="muted small">Pretend a customer sent a message, to see what the assistant does.</p>
    <label>Channel</label><select id="simch"><option value="whatsapp">WhatsApp</option><option value="gmail">Gmail</option></select>
    <label>From</label><input id="simfrom" value="Tulu bhai">
    <label>Message</label><textarea id="simbody" style="min-height:70px">Assalamu alaikum bhai, can you send me my last invoice please?</textarea>
    <div style="height:8px"></div><button class="btn" id="simgo">Pretend it arrived</button>
  </div>`;

  const collect = (section) => {
    const out = {};
    document.querySelectorAll(`[data-k^="${section}."]`).forEach((i) => {
      const path = i.dataset.k.split(".").slice(1);
      const val = i.type === "checkbox" ? i.checked : i.value.trim();
      if (path.length === 2) { out[path[0]] = out[path[0]] || {}; out[path[0]][path[1]] = val; } else out[path[0]] = val;
    });
    if (section === "ai" && out.model) { /* keep */ }
    return out;
  };
  $("#st").addEventListener("click", async (e) => {
    const sv = e.target.closest("[data-save]"), ts = e.target.closest("[data-test]"), rm = e.target.closest("[data-rm]");
    if (sv) await busy(sv, async () => { const body = collect(sv.dataset.save); if (sv.dataset.save === "ai") body.model = $('[data-k="ai.model"]').value; await api(`/settings/${sv.dataset.save}`, { body }); toast("Saved ✅"); });
    if (ts) await busy(ts, async () => { const r = await api(`/test/${ts.dataset.test}`, { body: {} }); toast(r.result, 6000); });
    if (rm && confirm("Disconnect this account?")) { await api(`/accounts/${rm.dataset.rm}`, { method: "DELETE" }); viewSettings(); }
  });
  $("#im_user").oninput = (e) => { const d = e.target.value.split("@")[1]; if (d) { $("#im_host").placeholder = `mail.${d}`; $("#im_shost").placeholder = `mail.${d}`; } };
  $("#im_go").onclick = (e) => busy(e.target, async () => {
    const r = await api("/accounts/imap", { body: { user: $("#im_user").value, pass: $("#im_pass").value, displayName: $("#im_name").value,
      imapHost: $("#im_host").value || $("#im_host").placeholder, imapPort: $("#im_port").value, smtpHost: $("#im_shost").value || $("#im_shost").placeholder, smtpPort: $("#im_sport").value, allowSelfSigned: $("#im_ss").checked } });
    toast(r.result, 6000); viewSettings();
  });
  $("#pushon").onclick = () => enablePush();
  $("#pushtest").onclick = async () => { try { await api("/push/test", { body: {} }); toast("Sent. You should see it in a moment."); } catch (e) { toast(e.message); } };
  $("#pwsave").onclick = async () => { try { await api("/settings/password", { body: { current: $("#pc").value, next: $("#pn").value } }); toast("Password changed ✅"); } catch (e) { toast(e.message); } };
  $("#logout").onclick = async () => { await api("/logout", { body: {} }); location.reload(); };
  $("#simgo").onclick = (e) => busy(e.target, async () => {
    const ch = $("#simch").value;
    await api("/simulate", { body: { channel: ch, fromName: $("#simfrom").value, fromAddr: ch === "whatsapp" ? "353870000000" : "customer@example.com", subject: ch === "gmail" ? "Invoice" : "", body: $("#simbody").value } });
    toast("Done. Check the To do list."); location.hash = "#home";
  });
}

async function enablePush() {
  try {
    if (!("serviceWorker" in navigator) || !("PushManager" in window)) throw new Error("This browser can't show notifications. On Android use Chrome; on iPhone install the app to the Home Screen first.");
    const perm = await Notification.requestPermission();
    if (perm !== "granted") throw new Error("Notifications were blocked. Allow them in the browser settings.");
    const reg = await navigator.serviceWorker.ready;
    const { key } = await api("/push/key");
    const pad = "=".repeat((4 - (key.length % 4)) % 4);
    const raw = atob((key + pad).replace(/-/g, "+").replace(/_/g, "/"));
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: Uint8Array.from(raw, (c) => c.charCodeAt(0)) });
    await api("/push/subscribe", { body: sub.toJSON() });
    toast("Notifications are on ✅");
  } catch (e) { toast(e.message, 6000); }
}

start().catch((e) => { document.body.innerHTML = `<p style="padding:20px">Could not load: ${esc(e.message)}</p>`; });
