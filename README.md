# Boss Assistant (BD Trading)

Personal assistant for the boss: email and WhatsApp requests, Sage 50 invoices and statements
(read through the sales dashboard), reminders with phone alarms, to-dos, route-wise customer calls,
payment chasing, and a hold-to-talk voice assistant. Nothing is ever sent to a customer without the boss tapping Send.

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
