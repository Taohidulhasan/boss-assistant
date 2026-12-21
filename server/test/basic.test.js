import { test } from "node:test";
import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import fs from "node:fs";
process.env.DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), "boss-test-"));

const { db } = await import("../src/db.js");
const { matchContacts } = await import("../src/contacts.js");
const wa = await import("../src/connectors/whatsapp.js");

test("voice names match saved nicknames", () => {
  db.prepare("INSERT INTO contacts(name, aliases, whatsapp) VALUES(?,?,?)").run("Tulu Food Store", "Tulu bhai", "353871112222");
  db.prepare("INSERT INTO contacts(name, whatsapp) VALUES(?,?)").run("Rahim Cash & Carry", "353879998888");
  assert.equal(matchContacts("Tulu bhai")[0].name, "Tulu Food Store");
  assert.equal(matchContacts("tullu")[0].name, "Tulu Food Store");
  assert.equal(matchContacts("Rahim bhai")[0].name, "Rahim Cash & Carry");
});

test("Irish numbers are normalised", () => {
  assert.equal(wa.normaliseNumber("087 111 2222"), "353871112222");
  assert.equal(wa.normaliseNumber("+353 87 111 2222"), "353871112222");
  assert.equal(wa.normaliseNumber("0044 7700 900000"), "447700900000");
});

test("WhatsApp webhook is parsed", () => {
  const msgs = wa.parseWebhook({ entry: [{ changes: [{ value: {
    contacts: [{ wa_id: "353871112222", profile: { name: "Tulu" } }],
    messages: [{ id: "wamid.1", from: "353871112222", timestamp: "1765890000", type: "text", text: { body: "send invoice pls" } }],
  } }] }] });
  assert.equal(msgs.length, 1);
  assert.equal(msgs[0].fromName, "Tulu");
  assert.equal(msgs[0].body, "send invoice pls");
});
