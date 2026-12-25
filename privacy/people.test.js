import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

process.env.ACTUAL_BUDGET_PRIVACY_DIR = fs.mkdtempSync(
  path.join(os.tmpdir(), "abmcp-people-"),
);
const people = await import("./people.js");

test("missing alias map is created empty on first load", () => {
  assert.equal(fs.existsSync(people.PEOPLE_FILE), false);
  const store = people.load();
  assert.deepEqual(store, { people: {}, links: {} });
  assert.equal(fs.existsSync(people.PEOPLE_FILE), true);
});

test("the same real name always gets the same alias, trimming/case/whitespace-insensitive", async () => {
  const a1 = await people.assignAlias("Caitlyn Mostert");
  const a2 = await people.assignAlias("  caitlyn   mostert ");
  assert.equal(a1.alias, a2.alias);
});

test("different people get different aliases", async () => {
  const a = await people.assignAlias("Person Alpha");
  const b = await people.assignAlias("Person Beta");
  assert.notEqual(a.alias, b.alias);
  assert.notEqual(a.number, b.number);
});

test("concurrent assignment for the same new name converges on one alias", async () => {
  const [x, y, z] = await Promise.all([
    people.assignAlias("Concurrent Person"),
    people.assignAlias("Concurrent Person"),
    people.assignAlias("Concurrent Person"),
  ]);
  assert.equal(x.alias, y.alias);
  assert.equal(y.alias, z.alias);
});

test("marking a business shows the real name instead of hiding it, and is reflected in lookup", async () => {
  await people.assignAlias("Woolworths");
  const entry = await people.markBusiness("Woolworths");
  assert.equal(entry.isBusiness, true);
  assert.equal(entry.reviewed, true);
  const store = people.load();
  assert.equal(people.lookup(store, "Woolworths").isBusiness, true);
});

test("linking a variant resolves it to the canonical person's alias", async () => {
  const canonical = await people.assignAlias("Caity Variant Target");
  await people.linkVariant("Caity Shortname", "Caity Variant Target");
  const store = people.load();
  const viaVariant = people.lookup(store, "Caity Shortname");
  assert.equal(viaVariant.alias, canonical.alias);
});

test("linking never fuzzy-merges on its own: an unlinked variant stays its own person", async () => {
  const a = await people.assignAlias("Robert Smith");
  const b = await people.assignAlias("Rob Smith");
  assert.notEqual(a.alias, b.alias);
});

test("unreviewed lists only payees not yet reviewed or marked a business", async () => {
  await people.assignAlias("Needs Review Person");
  const store = people.load();
  const names = people.listUnreviewed(store).map((r) => r.name);
  assert.ok(names.includes("needs review person"));
  assert.equal(names.includes("woolworths"), false); // reviewed via markBusiness above
});

test("persistence across a simulated restart: a fresh load() sees prior writes", async () => {
  await people.assignAlias("Persisted Person");
  const reloaded = JSON.parse(fs.readFileSync(people.PEOPLE_FILE, "utf8"));
  assert.ok(reloaded.people["persisted person"]);
});

test("a corrupt alias map throws rather than ever returning unmasked data", () => {
  fs.writeFileSync(people.PEOPLE_FILE, "{ not valid json");
  assert.throws(() => people.load());
});

test("markBusiness on an unknown payee fails clearly instead of creating one silently", async () => {
  fs.rmSync(people.PEOPLE_FILE, { force: true });
  await assert.rejects(() => people.markBusiness("Nobody Yet"));
});
