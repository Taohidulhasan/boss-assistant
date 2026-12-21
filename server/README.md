# Boss Assistant (BD Trading)

A personal assistant for the boss. It reads Gmail, Outlook and WhatsApp, gets invoices and statements from Sage (through the office sales dashboard), drafts replies, takes voice commands and sends reminders. **Nothing is ever sent until the boss taps Send.**

- **Dashboard**: works in any browser on a PC.
- **Android app**: the same dashboard, installed from Chrome ("Install app"). It has its own icon, works full screen and shows notifications.
- **Server**: one small Node.js program. It runs on an office PC so it can reach the sales dashboard at `192.168.1.12:8000`.

## What it does

| Job | How |
|---|---|
| Customer asks for an invoice or statement (email or WhatsApp) | AI spots it, finds the customer in Sage, gets the PDF from the sales dashboard and prepares a reply with the PDF attached. The boss checks it and taps **Send** (or **Download** to forward it themselves). |
| Every new email | Notification + a suggested reply. **Send**, **Save as draft** (goes into Gmail/Outlook drafts), **Rewrite** ("make it shorter"), or **Dismiss**. |
| Voice: "send last invoice to Tulu bhai" | Shows matching contacts → boss taps one → shows the invoice and message → boss taps **Send**. |
| Voice: "send our order link to Rahim" | Same, with the order link from Settings. |
| Voice: "remind me to pay VAT on the 20th at 10" | Saves a reminder; notification at that time. |
| Morning summary | A notification at 08:30 with what's waiting. |

## Run it

```bash
cp .env.example .env   # fill in PUBLIC_URL at least
npm ci
npm start              # http://localhost:3000
```

Windows (office PC): `powershell -ExecutionPolicy Bypass -File scripts\install-windows.ps1` installs Node.js, the app, and a start-up task.

Docker: `docker build -t boss-assistant . && docker run -d -p 3000:3000 -v boss-data:/data --env-file .env boss-assistant`

The first visit asks you to choose a password. Everything else (email, WhatsApp, Sage, AI key) is set up on the **Settings** page. See [SETUP.md](SETUP.md) for the step-by-step guide.

## Code map

- `src/server.js` - web server, API routes, WhatsApp webhook, Gmail/Outlook sign-in
- `src/processor.js` - the jobs: read message → fetch Sage docs → prepare task; `approveTask()` is the only place anything is sent
- `src/ai.js` - Claude calls (message analysis, voice command parsing, rewrites) with a keyword fallback when no API key is set
- `src/connectors/` - `email.js` (Gmail + Microsoft Graph), `whatsapp.js` (Cloud API), `sage.js` (sales dashboard), `oauth.js`
- `src/scheduler.js` - email polling, reminders, morning summary
- `public/` - the dashboard / Android app (no build step)
- `test/mock-dashboard.js` - a pretend sales dashboard for testing

Data is kept in `data/assistant.db` (SQLite) and `data/files/` (PDFs). Back up the `data` folder.
