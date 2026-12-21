// Routes read from the sales dashboard's database, and the debtors CSV export.
import { test } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
import { DatabaseSync } from "node:sqlite";
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "boss-dash-"));
process.env.DATA_DIR = dir;
process.env.DASHBOARD_DB = path.join(dir, "bdseafood.db");

const dash = new DatabaseSync(process.env.DASHBOARD_DB);
dash.exec(`
CREATE TABLE planning_routes (id INTEGER PRIMARY KEY, name TEXT, weekday INTEGER, active INTEGER, market TEXT);
CREATE TABLE planning_customer_day_routes (account_ref TEXT, weekday INTEGER, route_id INTEGER, stop INTEGER);
CREATE TABLE customers (id INTEGER PRIMARY KEY, sage_account_ref TEXT, name TEXT, phone TEXT);
INSERT INTO planning_routes VALUES (1,'Dublin Monday',0,1,'local'),(2,'Carlow Tuesday',1,1,'local'),(3,'Old route',2,0,'local');
INSERT INTO planning_customer_day_routes VALUES ('A1ASIAN',1,2,2),('ROYAN2',1,2,1),('NABAEXP',0,1,1);
INSERT INTO customers(sage_account_ref,name,phone) VALUES ('A1ASIAN','A1 Asian Foods','0871112221'),('ROYAN2','Royal Spice','0871112622'),('NABAEXP','Fultoli Express','0871112021');
`);
dash.close();

const feat = await import("../src/features.js");
const sage = await import("../src/connectors/sage.js");

test("routes come from the dashboard database, in stop order, inactive skipped", () => {
  const routes = feat.listRoutes();
  assert.deepEqual(routes.map((r) => [r.name, r.weekday]), [["Dublin Monday", 1], ["Carlow Tuesday", 2]]);
  const carlow = routes.find((r) => r.name === "Carlow Tuesday");
  assert.deepEqual(carlow.customers.map((c) => c.name), ["Royal Spice", "A1 Asian Foods"]);
  assert.equal(carlow.customers[0].key, "a:ROYAN2");
  assert.equal(carlow.customers[0].phone, "0871112622");
});

test("call list for a Tuesday uses the Tuesday route and logs calls by Sage ref", () => {
  const day = feat.callsForDay("2026-12-22"); // a Tuesday
  assert.equal(day.weekday, 2);
  assert.equal(day.toCall, 2);
  feat.logCall("a:ROYAN2", { outcome: "no_order" });
  assert.throws(() => feat.logCall("a:NOPE", { outcome: "ordered" }), /not found/);
  assert.equal(feat.findPhone("royal spice")[0].phone, "0871112622");
});

test("debtors CSV export is parsed, including quoted commas", () => {
  const rows = sage.parseCsv('\uFEFFsage_account_ref,name,phone,overdue,oldest_overdue_days\r\nROYAN2,"Royal Spice, Indian",0871112622,"20,104.50",62\r\nZERO,Paid Up,,0,\r\n');
  assert.equal(rows.length, 2);
  assert.equal(rows[0].name, "Royal Spice, Indian");
  assert.equal(rows[0].overdue, "20,104.50");
});

test("time zone helpers handle Irish winter and summer time", () => {
  assert.equal(feat.localToUtc("2026-12-21T10:00").toISOString(), "2026-12-21T10:00:00.000Z");
  assert.equal(feat.localToUtc("2026-07-01T10:00").toISOString(), "2026-07-01T09:00:00.000Z");
  assert.equal(feat.localParts(new Date("2026-12-22T12:00:00Z")).weekday, 2);
});
