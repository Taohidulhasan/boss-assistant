# Boss Assistant: email, WhatsApp and voice assistant for a business owner

A personal assistant for the owner of a small business, with a server, a PC web dashboard and a native Android app.
It reads incoming email and WhatsApp messages, finds the invoice or statement a customer is asking for, and prepares
the reply. **Nothing is sent to a customer until the owner taps Send.**

## Screenshots

| Waiting for approval | Inbox, summarised | Voice command | Reminders |
|---|---|---|---|
| ![Approval queue on a phone](docs/screenshots/phone-approvals.png) | ![Inbox on a phone](docs/screenshots/phone-inbox.png) | ![Voice command result](docs/screenshots/phone-voice.png) | ![Reminders](docs/screenshots/phone-reminders.png) |

![Approval queue on a PC](docs/screenshots/desktop-approvals.png)

These show the web dashboard at phone and PC size. All customers and messages are invented demo data.

## What it does

- **Customer requests:** spots a request for an invoice or statement, fetches the PDF from Sage 50 through the
  office sales dashboard, and drafts a reply with it attached.
- **Email replies:** suggests a reply to each new message, which the owner can send, save as a draft, rewrite or dismiss.
- **Voice commands:** hold to talk, for example "remind me to pay VAT on the 20th at 10".
- **Reminders and to-dos**, with phone alarms, plus a morning summary.
- **Customer calls and payment chasing**, organised by delivery route.

The message analysis and voice commands use the Claude API, with a simpler keyword fallback when no API key is set.

## What's in this repo

| Folder | What it is |
|---|---|
| `server/` | Node 22+ / Express / SQLite. Runs on the office PC (port 3000). Also serves the PC web dashboard (`server/public`). Server version 0.4. See `server/SETUP.md`. |
| `android/` | Native Android app (Kotlin + Jetpack Compose), package `ie.bdtrading.boss`, version 1.0.2. |
| `e2e/` | End-to-end test: real server + fake sales dashboard + app screen tests. |

## Secrets are NOT in this repo
- Server settings and keys go in `server/.env` (copy `.env.example`) or in Settings in the app / PC page.
- The Android release signing key and its password are kept outside the repo. Every app update must be signed with the same key, so keep a safe backup of it.

## Build
Server: `cd server && npm ci && npm test && npm start`

Android (needs JDK 17 and the Android SDK):
```
export BOSS_KEYSTORE=/path/to/boss-release.jks BOSS_KEYSTORE_PASSWORD=... BOSS_KEY_ALIAS=boss
cd android && ./gradlew testDebugUnitTest assembleRelease
```
APK: `android/app/build/outputs/apk/release/app-release.apk`

End-to-end: `bash e2e/run.sh`
