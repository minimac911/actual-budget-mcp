import assert from "node:assert/strict";
import { after, test } from "node:test";
import { Entry, findCredentials } from "@napi-rs/keyring";
import { expireUnlocks, findBudget, getUnlock, listBudgets, lock, saveBudget, saveUnlock } from "../src/secrets.ts";

const url = "https://secrets-test.invalid";
const caseUrl = "https://secrets-case-test.invalid";
const services = [url, caseUrl].map((u) => `actual-budget-mcp ${u}`);
after(() => services.forEach((s) => findCredentials(s).forEach((c) => new Entry(s, c.account).deletePassword())));

test("locked, unlocked, locked again", () => {
  assert.equal(getUnlock(url, "a"), null);
  saveUnlock(url, "a", "pw");
  assert.deepEqual(getUnlock(url, "a"), { password: "pw" });
  lock(url, "a");
  lock(url, "a");
  assert.equal(getUnlock(url, "a"), null);
});

test("a restart locks the budget and deletes the password", () => {
  const beforeRestart = Date.now() / 1000 - 40 * 86400;
  saveUnlock(url, "read", "pw", beforeRestart);
  assert.equal(getUnlock(url, "read"), null);
  saveUnlock(url, "startup", "pw", beforeRestart);
  saveUnlock(url, "current", "pw");
  expireUnlocks(url);
  assert.deepEqual(findCredentials(services[0]).map((c) => c.account), ["unlock current"]);
});

test("each budget has its own key, only for the server it was saved for", () => {
  saveBudget(url, { name: "mine", syncId: "1", key: "k1" });
  saveBudget(url, { name: "shared", syncId: "2", key: "k2" });
  assert.deepEqual(listBudgets(`${url}/path`).map((b) => [b.name, b.syncId, b.key]), [["mine", "1", "k1"], ["shared", "2", "k2"]]);
  saveBudget(url, { name: "MINE", syncId: "1", key: "k3" }); // replaces, never duplicates
  assert.equal(listBudgets(url).length, 2);
  for (const name of ["mine", "Mine", "MINE"]) assert.equal(findBudget(url, name).key, "k3");
  assert.throws(() => findBudget(url, "work"), /not set up.*MINE, shared/);
  assert.deepEqual(listBudgets("https://other.invalid"), []);
});

test("saving a name again with other capitals replaces the key", () => {
  // "mine" matters: with some names Windows happens to return the new entry, which would hide the bug.
  saveBudget(caseUrl, { name: "mine", syncId: "1", key: "old" });
  saveBudget(caseUrl, { name: "MINE", syncId: "1", key: "new" });
  assert.equal(findBudget(caseUrl, "mine").key, "new");
});
