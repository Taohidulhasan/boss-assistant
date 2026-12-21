// Times understood without Claude ("tomorrow at 3", "friday 10am", "in 2 hours").
import { test } from "node:test";
import assert from "node:assert/strict";
process.env.TZ = "Europe/Dublin";
const { ruleTime } = await import("../src/ai.js");
// Monday 21 Dec 2026, 13:20 Dublin time (UTC in winter)
const now = new Date("2026-12-21T13:20:00Z");

test("day words and times", () => {
  assert.deepEqual(ruleTime("remind me to call the bank tomorrow at 3pm", now), { due: "2026-12-22T15:00", rest: "remind me to call the bank" });
  assert.equal(ruleTime("call Tulu at 3", now).due, "2026-12-21T15:00");
  assert.equal(ruleTime("pay rent at 9", now).due, "2026-12-22T09:00"); // 9am already passed today
  assert.equal(ruleTime("ring Sage friday 10am", now).due, "2026-12-25T10:00");
  assert.equal(ruleTime("on monday check stock", now).due, "2026-12-28T09:00"); // next Monday, not today
  assert.equal(ruleTime("tonight lock up", now).due, "2026-12-21T20:00");
  assert.equal(ruleTime("at 15:30 meeting", now).due, "2026-12-21T15:30");
  assert.equal(ruleTime("in 2 hours call back", now).due, "2026-12-21T15:20");
  assert.equal(ruleTime("in 30 minutes", new Date("2026-12-21T23:50:00Z")).due, "2026-12-22T00:20");
  assert.equal(ruleTime("at 12am", now).due, "2026-12-22T00:00");
});

test("no time words gives no time", () => {
  assert.deepEqual(ruleTime("remind me to order boxes", now), { due: "", rest: "remind me to order boxes" });
  assert.equal(ruleTime("send 20 boxes", now).due, "");
});
