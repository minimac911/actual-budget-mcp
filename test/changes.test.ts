// Needs a throwaway Actual server prepared by test/seed.ts. See README.
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { Entry, findCredentials } from "@napi-rs/keyring";
import { close, updateTransaction } from "../src/actual.ts";
import { applyChanges, expiry, previewChanges } from "../src/changes.ts";
import { loadConfig } from "../src/config.ts";
import { lock, saveBudget, saveUnlock } from "../src/secrets.ts";

test("the writing method refuses every other field", () => {
  for (const field of ["amount", "date", "account", "schedule", "cleared", "payee_name"])
    assert.throws(() => updateTransaction("x", { category: null, [field]: "1" }), new RegExp(`Not allowed to change: ${field}`));
});

const fixture = process.env.ACTUAL_TEST_FIXTURE;
if (!fixture) test("changes against a test server", { skip: "ACTUAL_TEST_FIXTURE is not set" }, () => {});
else {
  const { url: server, ids, keys } = JSON.parse(fs.readFileSync(fixture, "utf8"));
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), "abm-"));

  // Sits between the server under test and Actual, so a connection can be lost on purpose.
  let fault: "none" | "drop" | "lose-reply" | "down" = "none";
  const proxy = http.createServer((req, res) => {
    const sending = req.url === "/sync/sync" && Number(req.headers["content-length"]) > 200;
    if (fault === "down" || (fault === "drop" && sending)) return void req.socket.destroy();
    if (req.url === "/sync/download-user-file") fault = "none";
    const target = new URL(req.url!, server);
    const forward = http.request(target, { method: req.method, headers: req.headers }, (reply) => {
      if (fault === "lose-reply" && sending) return void req.socket.destroy();
      res.writeHead(reply.statusCode!, reply.headers);
      reply.pipe(res);
    });
    req.pipe(forward);
  });

  let config: ReturnType<typeof loadConfig>;
  let service = "";

  const device = (command: object = {}) =>
    new Promise<any>((resolve, reject) => {
      const out = path.join(temp, "seen.json");
      spawn(process.execPath, ["test/other-device.ts", server, ids.changes.syncId, out, JSON.stringify(command)], {
        env: { ...process.env, TEST_KEY: keys.changes },
        stdio: "ignore",
      }).on("close", (code) => (code ? reject(new Error("other device failed")) : resolve(JSON.parse(fs.readFileSync(out, "utf8")))));
    });

  const month = new Date().toISOString().slice(0, 7);
  const day = (d: number) => `${month}-${String(d).padStart(2, "0")}`;
  const t = (note: string, amount: number, d: number, more = {}) => ({ amount, date: day(d), notes: note, ...more });
  let groceries = "";
  let byNote: Record<string, string> = {};
  const id = (note: string) => byNote[note];

  before(async () => {
    await new Promise<void>((r) => proxy.listen(0, "127.0.0.1", r));
    const url = `http://127.0.0.1:${(proxy.address() as { port: number }).port}`;
    service = `actual-budget-mcp ${url}`;
    const settings = path.join(temp, "settings.json");
    fs.writeFileSync(settings, JSON.stringify({ serverUrl: url }));
    config = loadConfig(settings);
    saveBudget(url, { name: "changes", syncId: ids.changes.syncId, key: keys.changes });
    saveUnlock(url, ids.changes.syncId);

    const seen = await device({
      setup: {
        Cheque: [
          t("u1", -1100, 1),
          t("u2", -1200, 2),
          t("u3", -1300, 3),
          t("u4", -1400, 4),
          t("u5", -1450, 4),
          t("split", -3000, 5, { subtransactions: [{ amount: -1000 }, { amount: -2000 }] }),
          t("half", -600, 6, { toSavingsPayee: true }),
          t("out", -5000, 10, { category: true }),
          t("same-a", -7000, 10),
          t("same-b", 7000, 10),
          t("sched", -8000, 10),
          t("off-out", -9000, 15, { category: true }),
          t("lost", -4100, 20),
          t("lost-out", -4200, 20),
        ],
        Savings: [
          t("in", 5000, 12),
          t("in-other", 5000, 13),
          t("in-far", 5000, 25),
          t("sched-in", 8000, 10),
          t("uneven", 4999, 10),
          t("in-split", 1000, 5),
          t("lost-in", 4200, 20),
        ],
        Invest: [t("off-in", 9000, 15), t("off-plain", -100, 1)],
      },
    });
    byNote = Object.fromEntries(seen.transactions.filter((x: any) => x.notes).map((x: any) => [x.notes, x.id]));
    groceries = seen.categories.find((c: any) => c.name === "Groceries").id;
    const linked = await device({ schedule: { id: id("sched"), date: day(10) } });
    assert.ok(find(linked, "sched").schedule);
  });

  after(async () => {
    fault = "none";
    await close();
    proxy.closeAllConnections();
    proxy.close();
    findCredentials(service).forEach((c) => new Entry(service, c.account).deletePassword());
  });

  const categorise = (...notes: string[]) =>
    previewChanges(config, "changes", notes.map((n) => ({ transaction: id(n), category: groceries })), []);
  const transfer = (...pairs: [string, string][]) =>
    previewChanges(config, "changes", [], pairs.map(([a, b]) => ({ first: id(a), second: id(b) })));
  const apply = (p: { preview_id: string; summary: string }) => applyChanges(config, "changes", p.preview_id, p.summary);
  const find = (seen: any, note: string) => seen.transactions.find((x: any) => x.id === id(note));
  const core = (seen: any) => seen.transactions.map((x: any) => [x.id, x.amount, x.date, x.account]);

  test("a preview numbers and totals the items, and writes nothing", async () => {
    const was = await device();
    const p = await categorise("u1", "u2");
    assert.equal(p.summary, "Categorise 2 transactions (23.00) in changes");
    assert.deepEqual(p.items.map((i) => i.number), [1, 2]);
    assert.deepEqual(p.items[0].transactions[0].changes, { category: { from: null, to: "Groceries" } });
    assert.equal((await device()).messages, was.messages);
  });

  test("items that may not be categorised are refused by name", async () => {
    const seen = await device();
    const bank = seen.transactions.find((x: any) => x.transfer_id);
    const parent = seen.transactions.find((x: any) => x.is_parent);
    const cases: [string, RegExp][] = [
      [find(seen, "out").id, /already has a category/],
      [bank.id, /transfer between budget accounts/],
      [parent.id, /parent of a split/],
      [id("off-plain"), /off-budget/],
      [id("half"), /transfer payee but no linked side/],
      ["nope", /does not exist/],
    ];
    for (const [transaction, reason] of cases)
      await assert.rejects(previewChanges(config, "changes", [{ transaction, category: groceries }], []), reason);
    await assert.rejects(categorise("u1", "u1"), /listed twice/);
    const many = Array.from({ length: 26 }, () => ({ transaction: id("u1"), category: groceries }));
    await assert.rejects(async () => previewChanges(config, "changes", many, []), /At most 25/);
    lock(config.serverUrl, ids.changes.syncId);
    await assert.rejects(categorise("u1"), /locked/);
    saveUnlock(config.serverUrl, ids.changes.syncId);
    assert.equal((await device()).messages, seen.messages);
  });

  test("pairs that are not a transfer are refused, and the preview shows what linking changes", async () => {
    await assert.rejects(transfer(["out", "uneven"]), /not exactly opposite/);
    await assert.rejects(transfer(["same-a", "same-b"]), /same account/);
    await assert.rejects(transfer(["out", "in-far"]), /more than 7 days/);
    await assert.rejects(transfer(["sched", "sched-in"]), /different schedules/);
    const seen = await device();
    const linked = seen.transactions.find((x: any) => x.transfer_id);
    await assert.rejects(previewChanges(config, "changes", [], [{ first: linked.id, second: linked.transfer_id }]), /already linked/);
    await assert.rejects(previewChanges(config, "changes", [], [{ first: seen.transactions.find((x: any) => x.is_child && x.amount === -1000).id, second: id("in-split") }]), /part of a split/);

    const p = await transfer(["out", "in"]);
    assert.equal(p.summary, "Link 1 transfer (50.00) in changes");
    const [out, into] = p.items[0].transactions;
    assert.deepEqual(out.changes.category, { from: "Groceries", to: null });
    assert.deepEqual(out.changes.notes, { from: "out", to: "out | in" });
    assert.deepEqual(into.changes.notes, { from: "in", to: "out | in" });
    assert.deepEqual(p.items[0].other_possible_matches!.map((m: any) => m.id), [id("in-other")]);
  });

  test("apply refuses a wrong summary, an expired or used preview, a lock and an out-of-date item", async () => {
    const p = await categorise("u1");
    const was = await device();
    await assert.rejects(apply({ ...p, summary: "yes" }), /summary does not match/);
    await assert.rejects(apply({ ...p, preview_id: "nope" }), /no such preview/);
    lock(config.serverUrl, ids.changes.syncId);
    await assert.rejects(apply(p), /locked/);
    saveUnlock(config.serverUrl, ids.changes.syncId);
    const normal = expiry.ms;
    expiry.ms = -1;
    await assert.rejects(apply(p), /expired/);
    expiry.ms = normal;
    assert.equal((await device()).messages, was.messages);

    const stale = await categorise("u1", "u2");
    const edited = await device({ update: { id: id("u2"), fields: { notes: "u2 edited" } } });
    await assert.rejects(apply(stale), /item 2 changed/);
    assert.equal((await device()).messages, edited.messages);

    const good = await categorise("u1");
    assert.equal((await apply(good)).success, true);
    const applied = await device();
    await assert.rejects(apply(good), /already applied/);
    assert.equal((await device()).messages, applied.messages);
  });

  test("another device sees exactly the previewed changes, and undo puts them back", async () => {
    const was = await device();
    const p = await previewChanges(
      config,
      "changes",
      [{ transaction: id("u3"), category: groceries }],
      [{ first: id("out"), second: id("in") }, { first: id("off-out"), second: id("off-in") }],
    );
    const result = await apply(p);
    assert.deepEqual([result.success, result.saved_items, result.not_saved_items], [true, [1, 2, 3], []]);
    const now = await device();
    assert.deepEqual(core(now), core(was));
    assert.deepEqual(now.rules, was.rules);
    assert.equal(find(now, "u3").category, groceries);
    const changed = now.transactions.filter((x: any, i: number) => JSON.stringify(x) !== JSON.stringify(was.transactions[i]));
    assert.deepEqual(changed.map((x: any) => x.id).sort(), [id("u3"), id("out"), id("in"), id("off-out"), id("off-in")].sort());
    const [out, into] = [find(now, "out"), find(now, "in")];
    assert.deepEqual([out.transfer_id, into.transfer_id], [into.id, out.id]);
    assert.deepEqual([out.category, into.category, out.notes, into.notes], [null, null, "out | in", "out | in"]);
    assert.equal(find(now, "off-out").category, groceries);

    const undone = await apply(result.undo!);
    assert.match(result.undo!.summary, /^Undo: restore the category of 1 transaction \(13\.00\) and restore 2 transfer pairs/);
    assert.equal(undone.success, true);
    const back = await device();
    assert.deepEqual(core(back), core(was));
    for (const note of ["u3", "out", "in", "off-out", "off-in"]) {
      const [a, b] = [find(back, note), find(was, note)];
      for (const f of ["category", "payee", "transfer_id", "notes"]) assert.equal(a[f] ?? null, b[f] ?? null, `${note} ${f}`);
    }
  });

  test("undo refuses an item edited since", async () => {
    const { undo } = await apply(await categorise("u4"));
    const edited = await device({ update: { id: id("u4"), fields: { notes: "u4 edited" } } });
    await assert.rejects(apply(undo!), /item 1 changed/);
    assert.equal((await device()).messages, edited.messages);
  });

  test("changes that never reach the server are reported as not saved", async () => {
    const p = await categorise("lost");
    fault = "drop";
    const result = await apply(p);
    assert.deepEqual([result.success, result.saved_items, result.not_saved_items], [false, [], [1]]);
    assert.equal(result.undo, undefined);
    assert.equal(find(await device(), "lost").category, null);
  });

  test("changes that arrived although the reply was lost are reported as saved", async () => {
    const p = await transfer(["lost-out", "lost-in"]);
    fault = "lose-reply";
    const result = await apply(p);
    assert.deepEqual([result.saved_items, result.not_saved_items], [[1], []]);
    assert.match(result.problem!, /downloaded again/);
    assert.ok(result.undo);
    assert.equal(find(await device(), "lost-out").transfer_id, id("lost-in"));
  });

  test("when the server cannot be reached to check, nothing is claimed", async () => {
    const p = await categorise("u5");
    // Down as soon as the changes are first sent.
    const onRequest = (req: http.IncomingMessage) => {
      if (req.url === "/sync/sync" && Number(req.headers["content-length"]) > 200) fault = "down";
    };
    proxy.prependListener("request", onRequest);
    await assert.rejects(apply(p), /could not be reached to check/);
    await assert.rejects(apply(p), /already applied|Could not reach/);
    proxy.off("request", onRequest);
    fault = "none";
    assert.equal(find(await device(), "u5").category, null);
  });
}
