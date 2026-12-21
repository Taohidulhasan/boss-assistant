# Setup guide

Do these once. Each step can be done on a different day. The app works with whatever is connected so far.

## 1. Put the assistant on an office PC

The assistant must run inside the office network so it can read the sales dashboard (`192.168.1.12:8000`). The best place is the **dashboard PC (.12) itself**, or any PC that stays switched on.

1. Copy the `boss-assistant` folder to that PC, e.g. `C:\BossAssistant`.
2. Open PowerShell **as Administrator** in that folder and run:
   `powershell -ExecutionPolicy Bypass -File scripts\install-windows.ps1`
3. Open `http://localhost:3000` on that PC and choose a password.

## 2. Give it a secure web address (so the phone works outside the office)

Your phone, WhatsApp and Google/Microsoft sign-in need an `https://` address. The free, safe way is **Cloudflare Tunnel** (no router changes):

1. Make a free Cloudflare account and add a domain (or buy a cheap one there, ~€10/year).
2. Zero Trust › Networks › Tunnels › Create tunnel › install the connector on the same PC (copy-paste one command).
3. Public hostname: `assistant.yourdomain.ie` → `http://localhost:3000`.
4. Put that address in `.env` as `PUBLIC_URL=https://assistant.yourdomain.ie` and restart the PC (or the "BossAssistant" task).

## 3. Connect Sage (sales dashboard)

1. In the sales dashboard, create a user just for the assistant (e.g. `assistant`), with permission to view customers, invoices and statements.
2. In Boss Assistant › Settings › Sage, enter `http://192.168.1.12:8000`, that username and password, then tap **Test**.

## 4. Connect the AI

1. Go to [console.anthropic.com](https://console.anthropic.com), add a payment card and set a **monthly spend limit** (e.g. €50).
2. API keys › Create key. Paste it in Settings › AI and tap **Test**.
3. Choose **Best quality** or **Budget**. The page shows what you've spent this month.

## 5. Connect email

- **Gmail**: one-time Google Cloud setup (instructions are in Settings › Email › "One-time setup for Gmail sign-in"), then tap **Connect Gmail**.
- **Outlook**: one-time Microsoft setup (instructions in Settings), then tap **Connect Outlook**.

You can connect several mailboxes.

## 6. Connect WhatsApp

Uses the official WhatsApp Business Platform with **coexistence**, so your number keeps working in the WhatsApp Business app on your phone.

1. In Meta Business Suite › WhatsApp Manager, add your number and choose to keep using the app.
2. In Meta for Developers › your app › WhatsApp › Configuration, set the webhook to the URL shown in Settings › WhatsApp, with the verify token you choose. Subscribe to **messages**.
3. Paste the Phone number ID, a permanent access token and the App secret into Settings › WhatsApp. Tap **Test**.
4. Optional: create two message templates in WhatsApp Manager so the assistant can message customers who haven't written in the last 24 hours:
   - a text template with one variable, e.g. `general_update`: "{{1}}"
   - a document template with a **Document** header and one variable, e.g. `invoice_document`: "{{1}}"

Note: WhatsApp only sends 1-to-1 chats to the assistant, not group chats. WhatsApp charges small per-message fees.

## 7. Install the app on your Android phone

1. Open **Chrome** on the phone and go to your `PUBLIC_URL`.
2. ⋮ menu › **Install app**.
3. Open it, log in, go to Settings › **Turn on notifications here**, then **Send test**.

## 8. Add nicknames

Settings › Contacts: people who message you are added automatically. Add nicknames like "Tulu bhai" so voice commands find them.
