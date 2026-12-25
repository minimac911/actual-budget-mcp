import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

// dataDir() reads this env var once, at import time, so it must be set before the first import.
process.env.ACTUAL_BUDGET_PRIVACY_DIR = fs.mkdtempSync(
  path.join(os.tmpdir(), "abmcp-config-"),
);
const config = await import("./config.js");

test("missing config file reports missing, not invalid", () => {
  const result = config.load();
  assert.equal(result.ok, false);
  assert.equal(result.reason, "missing");
});

test("init creates an empty, valid config", async () => {
  await config.init();
  const result = config.load();
  assert.equal(result.ok, true);
  assert.deepEqual(result.data, { budgets: {} });
});

test("init refuses to run twice", async () => {
  await assert.rejects(() => config.init());
});

test("setAccountMasked turns masking on and off for one account", async () => {
  await config.setAccountMasked("caitlyn", "acc-1", true);
  let result = config.load();
  assert.deepEqual(result.data.budgets.caitlyn.maskedAccountIds, ["acc-1"]);

  await config.setAccountMasked("caitlyn", "acc-2", true);
  result = config.load();
  assert.deepEqual(
    new Set(result.data.budgets.caitlyn.maskedAccountIds),
    new Set(["acc-1", "acc-2"]),
  );

  await config.setAccountMasked("caitlyn", "acc-1", false);
  result = config.load();
  assert.deepEqual(result.data.budgets.caitlyn.maskedAccountIds, ["acc-2"]);
});

test("setAlias sets and removes a structural alias", async () => {
  await config.setAlias("caitlyn", "categoryAliases", "cat-1", "Gift Fund");
  let result = config.load();
  assert.equal(result.data.budgets.caitlyn.categoryAliases["cat-1"], "Gift Fund");

  await config.setAlias("caitlyn", "categoryAliases", "cat-1", undefined);
  result = config.load();
  assert.equal("cat-1" in result.data.budgets.caitlyn.categoryAliases, false);
});

test("a malformed config file (wrong shape) is reported invalid, not thrown", async () => {
  fs.writeFileSync(config.CONFIG_FILE, JSON.stringify({ budgets: "not-an-object" }));
  const result = config.load();
  assert.equal(result.ok, false);
  assert.equal(result.reason, "invalid");
});

test("unreadable JSON is reported invalid, not thrown", async () => {
  fs.writeFileSync(config.CONFIG_FILE, "{ this is not json");
  const result = config.load();
  assert.equal(result.ok, false);
});
