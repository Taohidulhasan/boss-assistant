#!/bin/bash
# Starts the real assistant server + a fake dashboard, then runs the app's end-to-end test against them.
set -e
D=$(mktemp -d)
node /home/user/work/e2e/make-dash-db.mjs $D/bdseafood.db
node /home/user/work/e2e/fake-dashboard.mjs 8999 > $D/dash.log 2>&1 & DP=$!
cd /home/user/work/server
PORT=3999 DATA_DIR=$D DASHBOARD_DB=$D/bdseafood.db ADMIN_PASSWORD=e2e-password-1 TZ=Europe/Dublin ANTHROPIC_API_KEY= node --no-warnings src/server.js > $D/server.log 2>&1 & SP=$!
trap "kill $DP $SP 2>/dev/null" EXIT
for i in $(seq 50); do curl -s localhost:3999/api/session >/dev/null && break; sleep 0.2; done
cd /home/user/work/android
BOSS_E2E_URL=http://127.0.0.1:3999 BOSS_E2E_PASSWORD=e2e-password-1 BOSS_E2E_DASH=http://127.0.0.1:8999 ANDROID_HOME=/home/user/android-sdk \
  ./gradlew testDebugUnitTest --tests 'ie.bdtrading.boss.AppFlowTest' --tests 'ie.bdtrading.boss.ScreensTest' --rerun-tasks --no-daemon -q 2>&1 | grep -v JAVA_ || true
echo "--- server log tail"; tail -15 $D/server.log
