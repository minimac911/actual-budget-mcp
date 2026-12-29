// Needs a throwaway Actual server prepared by test/seed.ts. See README.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, test } from "node:test";
import { Entry, findCredentials } from "@napi-rs/keyring";
import { closeIfLocked, idle, openOnce, readBudget, removeLeftovers } from "../src/actual.ts";
import { loadConfig } from "../src/config.ts";
import { getUnlock, listBudgets, lock, saveBudget, saveUnlock } from "../src/secrets.ts";

const fixture = process.env.ACTUAL_TEST_FIXTURE;
const skip = fixture ? false : "ACTUAL_TEST_FIXTURE is not set";
const { url, ids, keys } = fixture ? JSON.parse(fs.readFileSync(fixture, "utf8")) : { url: "http://localhost", ids: {}, keys: {} };
const settings = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "abm-")), "settings.json");
fs.writeFileSync(settings, JSON.stringify({ serverUrl: url }));
const config = loadConfig(settings);
const env = { ...process.env, ACTUAL_MCP_SETTINGS: settings, TEST_KEY: keys.shared };
const copies = () => (fs.existsSync(config.dataDir) ? fs.readdirSync(config.dataDir) : []);
const service = `actual-budget-mcp ${new URL(url).origin}`;
const forget = () => findCredentials(service).forEach((c) => new Entry(service, c.account).deletePassword());
after(forget);
const setUp = () => {
  for (const name of ["mine", "shared"]) saveBudget(url, { name, syncId: ids[name].syncId, key: keys[name] });
  saveUnlock(url, ids.mine.syncId, "file-pw");
  saveUnlock(url, ids.shared.syncId);
};
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

const run = (args: string[], input?: string) =>
  new Promise<{ code: number | null; out: string }>((resolve) => {
    const p = spawn(process.execPath, ["src/cli.ts", ...args], { env });
    let out = "";
    p.stdout.on("data", (d) => (out += d));
    p.stderr.on("data", (d) => (out += d));
    p.on("close", (code) => resolve({ code, out }));
    p.stdin.end(input);
  });

test("setup, unlock and lock commands", { skip }, async () => {
  forget();
  assert.match((await run(["unlock", "mine"])).out, /npm run setup/);
  const badKey = `actual_${"x".repeat(43)}`;
  for (const entry of ["my-server-password", badKey, keys.both]) {
    const refused = await run(["setup", "mine"], `${entry}\n`);
    assert.equal(refused.code, 1);
    assert.ok(!refused.out.includes(entry));
    assert.deepEqual(listBudgets(url), []);
  }
  for (const name of ["mine", "shared"]) {
    const ok = await run(["setup", name], `${keys[name]}\n`);
    assert.equal(ok.code, 0, ok.out);
    assert.match(ok.out, new RegExp(`called "${name}"`));
    assert.ok(!ok.out.includes(keys[name]));
  }
  const refused = await run(["unlock", "mine"], "wrong-pw\n");
  assert.equal(refused.code, 1);
  assert.doesNotMatch(refused.out, /wrong-pw/);
  assert.equal(getUnlock(url, ids.mine.syncId), null);
  assert.equal((await run(["unlock", "mine"], "file-pw\n")).code, 0);
  assert.equal((await run(["unlock", "shared"])).code, 0);
  assert.deepEqual(copies(), []);
  assert.equal(await readBudget(config, "mine", async (r) => (await r.getAccounts()).length), 2);
  assert.equal((await run(["lock", "mine"])).code, 0);
  await assert.rejects(readBudget(config, "mine", async () => 1), /npm run unlock "mine"/);
  assert.deepEqual(copies(), []);
});

test("one budget is open at a time, reused, and errors hide secrets", { skip }, async () => {
  setUp();
  const look = async (r: any) => ({ id: (await r.getCategoryGroups()).find((g: any) => g.name === "Test group").id, copy: copies().join() });
  const [a, again, failed, b] = await Promise.allSettled([
    readBudget(config, "mine", look),
    readBudget(config, "mine", look),
    readBudget(config, "mine", async () => { throw new Error(`boom ${keys.mine} file-pw`); }),
    readBudget(config, "shared", look),
  ]) as any[];
  assert.deepEqual(again.value, a.value);
  assert.notEqual(b.value.id, a.value.id);
  assert.notEqual(b.value.copy, a.value.copy);
  assert.equal(copies().length, 1);
  assert.equal(failed.reason.message, "boom [hidden] [hidden]");
  lock(url, ids.shared.syncId);
  await closeIfLocked();
  assert.deepEqual(copies(), []);
});

test("an open copy is deleted when idle, and soon after a lock from the terminal", { skip }, async () => {
  setUp();
  const normal = idle.ms;
  assert.equal(normal, 120_000);
  await readBudget(config, "shared", async () => 1);
  await wait(1500);
  assert.equal(copies().length, 1);
  assert.equal((await run(["lock", "shared"])).code, 0);
  await wait(1500);
  assert.deepEqual(copies(), []);
  setUp();
  idle.ms = 300;
  await readBudget(config, "shared", async () => 1);
  await wait(1800);
  idle.ms = normal;
  assert.deepEqual(copies(), []);
});

test("changes made elsewhere show up while the budget is open", { skip }, async () => {
  setUp();
  const count = (r: any): Promise<number> => r.aqlQuery(r.q("payees").select(["id"])).then((x: any) => x.data.length);
  const first = await readBudget(config, "shared", count);
  await new Promise<void>((resolve, reject) =>
    spawn(process.execPath, ["test/add-payee.ts", ids.shared.syncId], { env, stdio: "ignore" }).on("close", (c) => (c ? reject(new Error("helper failed")) : resolve())));
  assert.equal(await readBudget(config, "shared", count), first + 1);
  lock(url, ids.shared.syncId);
  await closeIfLocked();
});

test("a key cannot open other budgets, a revoked key asks for setup, and an unreachable server says so", { skip }, async () => {
  const open = (syncId: string, key: string, serverUrl = url) =>
    openOnce({ ...config, serverUrl }, { name: "x", syncId, key }, undefined, async () => 1);
  await assert.rejects(open(ids.work.syncId, keys.mine), /not found/);
  await assert.rejects(open(ids.shared.syncId, `actual_${"x".repeat(43)}`), /npm run setup/);
  await assert.rejects(open(ids.shared.syncId, keys.shared, "http://127.0.0.1:9"), /Could not reach/);
  assert.deepEqual(copies(), []);
});

const child = (mode: string) => {
  const p = spawn(process.execPath, ["test/child.ts", ids.shared.syncId, mode], { env });
  return new Promise<typeof p>((resolve) => p.stdout.once("data", () => resolve(p)));
};
const exited = (p: any) => new Promise((r) => p.once("close", r));

test("closing normally mid-request deletes the copy", { skip }, async () => {
  const p = await child("finish");
  assert.equal(copies().length, 1);
  const done = exited(p);
  p.stdin.end();
  await done;
  assert.deepEqual(copies(), []);
});

test("a forced stop leaves a copy that the next start deletes, but running ones are kept", { skip }, async () => {
  const p = await child("hang");
  removeLeftovers(config);
  assert.equal(copies().length, 1);
  const done = exited(p);
  p.kill("SIGKILL");
  await done;
  assert.equal(copies().length, 1);
  removeLeftovers(config);
  assert.deepEqual(copies(), []);
});
