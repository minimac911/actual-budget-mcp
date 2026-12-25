import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.ACTUAL_BUDGET_PRIVACY_DIR = fs.mkdtempSync(
  path.join(os.tmpdir(), "abmcp-mask-"),
);
const config = await import("./config.js");
const { loadMaskContext } = await import("./mask.js");

const ACCOUNTS = new Set(["acc-1", "acc-2"]);

test("missing config: fails safe to masking every account, with a generic warning", () => {
  const mask = loadMaskContext("caitlyn", ACCOUNTS);
  assert.equal(mask.failSafe, true);
  assert.equal(mask.isMasked("acc-1"), true);
  assert.equal(mask.isMasked("acc-2"), true);
  assert.ok(mask.warning);
  assert.doesNotMatch(mask.warning, /[A-Z][a-z]+ [A-Z][a-z]+/); // no "Real Name"-shaped text
});

test("valid config masks only the configured account", async () => {
  await config.init();
  await config.setAccountMasked("caitlyn", "acc-2", true);
  const mask = loadMaskContext("caitlyn", ACCOUNTS);
  assert.equal(mask.failSafe, false);
  assert.equal(mask.isMasked("acc-1"), false);
  assert.equal(mask.isMasked("acc-2"), true);
});

test("a configured account that no longer exists fails safe to masking everything", () => {
  const mask = loadMaskContext("caitlyn", new Set(["acc-1"])); // acc-2 vanished
  assert.equal(mask.failSafe, true);
  assert.equal(mask.isMasked("acc-1"), true);
});

test("structural aliases apply regardless of mask state, real aliases never leak as fallback", async () => {
  await config.setAlias("caitlyn", "accountAliases", "acc-1", "Family Card");
  const mask = loadMaskContext("caitlyn", ACCOUNTS);
  assert.equal(mask.displayAccount("acc-1", "Caitlyn's Capitec"), "Family Card");
  assert.equal(mask.displayAccount("acc-2", "Joint Savings"), "Joint Savings");
});

test("displayPayee: new payee in a masked account is aliased and notes are flagged for omission", async () => {
  const mask = loadMaskContext("caitlyn", ACCOUNTS);
  const result = await mask.displayPayee("acc-2", "Brand New Payee");
  assert.notEqual(result.text, "Brand New Payee");
  assert.match(result.text, /^Person \d+$/);
  assert.equal(result.omitNotes, true);
});

test("displayPayee: a new payee in an unmasked account is shown as-is", async () => {
  const mask = loadMaskContext("caitlyn", ACCOUNTS);
  const result = await mask.displayPayee("acc-1", "Unmasked Payee");
  assert.equal(result.text, "Unmasked Payee");
  assert.equal(result.omitNotes, false);
});

test("displayPayee: once aliased, the same person is aliased in an unmasked account too", async () => {
  const mask = loadMaskContext("caitlyn", ACCOUNTS);
  const first = await mask.displayPayee("acc-2", "Cross Account Person");
  const second = await mask.displayPayee("acc-1", "Cross Account Person");
  assert.equal(second.text, first.text);
  assert.equal(second.omitNotes, true);
});

test("displayPayee: a business is always shown by its real name, even in a masked account", async () => {
  const { markBusiness, assignAlias } = await import("./people.js");
  await assignAlias("Local Shop");
  await markBusiness("Local Shop");
  const mask = loadMaskContext("caitlyn", ACCOUNTS);
  const result = await mask.displayPayee("acc-2", "Local Shop");
  assert.equal(result.text, "Local Shop");
  assert.equal(result.omitNotes, false);
});
