// Needs a throwaway Actual server prepared by test/seed.ts. See README.
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { Entry, findCredentials } from "@napi-rs/keyring";
import { reader } from "../src/actual.ts";
import { saveBudget, saveUnlock } from "../src/secrets.ts";

test("reading tools reach only read methods, and one method can write", () => {
  assert.deepEqual(Object.keys(reader).sort(), [
    "aqlQuery", "getAccountBalance", "getAccounts", "getBudgetMonth", "getCategoryGroups", "getCategoryTemplateAmount", "q",
  ]);
  const src = path.join(import.meta.dirname, "..", "src");
  for (const f of fs.readdirSync(src)) {
    const text = fs.readFileSync(path.join(src, f), "utf8");
    if (f !== "actual.ts") assert.doesNotMatch(text, /@actual-app/, f);
    else
      assert.deepEqual([...new Set([...text.matchAll(/\bactual\.(\w+)/g)].map((m) => m[1]))].sort(), [
        ...Object.keys(reader), "downloadBudget", "getBudgets", "init", "sync", "updateTransaction",
      ].sort());
  }
  // Only the apply step is handed the writing method.
  for (const f of fs.readdirSync(src))
    if (f !== "actual.ts") assert.doesNotMatch(fs.readFileSync(path.join(src, f), "utf8"), /\bupdateTransaction\b/, f);
  const sent = [...fs.readFileSync(path.join(src, "actual.ts"), "utf8").matchAll(/\.send\(([^)]*)\)/g)].map((m) => m[1]);
  assert.deepEqual(sent, ['"close-budget"']);
});

const fixture = process.env.ACTUAL_TEST_FIXTURE;
const skip = fixture ? false : "ACTUAL_TEST_FIXTURE is not set";
if (fixture) {
  const { url: seeded, ids, keys } = JSON.parse(fs.readFileSync(fixture, "utf8"));
  const url = seeded.replace("127.0.0.1", "localhost"); // separate credentials from access.test.ts
  const service = `actual-budget-mcp ${url}`;
  const settings = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "abm-")), "settings.json");
  fs.writeFileSync(settings, JSON.stringify({ serverUrl: url }));
  const client = new Client({ name: "test", version: "1" });
  const month = new Date().toISOString().slice(0, 7);
  let stderr = "";
  const protocolErrors: Error[] = [];

  const raw = async (name: string, args = {}) => {
    const result: any = await client.callTool({ name, arguments: args });
    return { isError: !!result.isError, text: result.content[0].text as string };
  };
  const call = async (name: string, args = {}) => {
    const { isError, text } = await raw(name, args);
    assert.ok(!isError, text);
    return JSON.parse(text);
  };
  const query = (args: object) => call("query", { budget: "mine", ...args });

  before(async () => {
    for (const name of ["mine", "shared"]) saveBudget(url, { name, syncId: ids[name].syncId, key: keys[name] });
    saveUnlock(url, ids.mine.syncId, "file-pw");
    saveUnlock(url, ids.shared.syncId);
    const transport = new StdioClientTransport({
      command: process.execPath, args: ["src/server.ts"], stderr: "pipe",
      env: { ...(process.env as Record<string, string>), ACTUAL_MCP_SETTINGS: settings },
    });
    transport.stderr!.on("data", (d) => (stderr += d));
    client.onerror = (e) => protocolErrors.push(e); // anything on stdout that is not protocol lands here
    await client.connect(transport);
  });
  after(async () => {
    await client.close();
    findCredentials(service).forEach((c) => new Entry(service, c.account).deletePassword());
  });

  test("overview has balances, note templates and automations", async () => {
    const o = await call("get_overview", { budget: "mine" });
    assert.deepEqual(o.accounts.map((a: any) => [a.name, a.balance]).sort(), [["Cheque", 70750], ["Savings", 5000]]);
    const cats = Object.fromEntries(o.categoryGroups.flatMap((g: any) => g.categories).map((c: any) => [c.name, c]));
    assert.match(cats.Groceries.note, /#template 500/);
    assert.equal(cats.Groceries.automations, undefined);
    assert.equal(cats.Auto.automations[0].monthly, 75);
  });

  test("month shows template amounts and broken templates, and budgets nothing", async () => {
    const read = async () => {
      const m = await call("get_budget_month", { budget: "mine", month });
      return { m, cats: Object.fromEntries(m.categoryGroups.flatMap((g: any) => g.categories).map((c: any) => [c.name, c])) };
    };
    const { m, cats } = await read();
    assert.equal(cats.Groceries.templateAmount, 50000);
    assert.equal(cats.Groceries.spent, -4250);
    assert.equal(cats.Auto.templateAmount, 7500);
    assert.ok(cats.Broken.templateError);
    assert.equal(cats.Broken.templateAmount, undefined);
    const again = await read();
    assert.deepEqual(again.m, m);
    assert.equal(again.m.totalBudgeted, 0);
  });

  test("queries group, cut off long results and explain bad fields", async () => {
    const spending = await query({
      table: "transactions",
      filter: { "account.offbudget": false, "category.is_income": false, date: { $gte: `${month}-01` } },
      select: ["category.name", { total: { $sum: "$amount" } }],
      groupBy: ["category.name"],
      orderBy: ["category.name"],
    });
    assert.deepEqual(spending, {
      rows: [{ "category.name": "Groceries", total: -4250 }, { "category.name": "Investing", total: -20000 }],
      truncated: false,
    });
    const byMonth = await query({ table: "transactions", select: [{ m: { $month: "$date" } }, { n: { $count: "$id" } }], groupBy: [{ $month: "$date" }] });
    assert.equal(byMonth.rows[0].m, month);
    const two = await query({ table: "transactions", select: ["id"], limit: 2 });
    assert.equal(two.rows.length, 2);
    assert.equal(two.truncated, true);
    const bad = await raw("query", { budget: "mine", table: "transactions", select: ["nonsense"] });
    assert.ok(bad.isError);
    assert.match(bad.text, /nonsense/);
  });

  test("the documented filters leave out transfers and starting balances", async () => {
    const total = async (filter: object) =>
      (await query({ table: "transactions", filter, select: [{ t: { $sum: "$amount" } }, { n: { $count: "$id" } }] })).rows[0];
    const base = { "account.offbudget": false, transfer_id: null, starting_balance_flag: false };
    assert.equal((await total({ ...base, "category.is_income": true })).n, 0);
    assert.equal((await total({ ...base, category: null })).n, 0);
    assert.ok((await total({ "account.offbudget": false })).n > 3);
    const { tools } = await client.listTools();
    assert.equal(tools.find((t) => t.name === "apply_changes")!.annotations!.destructiveHint, true);
    assert.equal(tools.find((t) => t.name === "preview_changes")!.annotations!.readOnlyHint, true);
    const help = tools.find((t) => t.name === "query")!.description!;
    for (const word of ["hundredths", "transfer_id", "starting_balance_flag", "category.name", "imported_payee"]) assert.ok(help.includes(word), word);
  });

  test("locking, unavailable budgets, and no secrets or stray output", async () => {
    assert.match((await raw("get_overview", { budget: "work" })).text, /not set up/);
    const copies = () => fs.readdirSync(path.join(path.dirname(settings), "data"));
    assert.equal(copies().length, 1); // still open from the previous request
    await call("lock_budget", { budget: "mine" });
    assert.deepEqual(copies(), []);
    const locked = await raw("get_overview", { budget: "mine" });
    assert.match(locked.text, /npm run unlock "mine"/);
    assert.deepEqual((await call("list_budgets")).map((b: any) => b.locked), [true, false]);
    saveBudget(url, { name: "shared", syncId: ids.shared.syncId, key: `actual_${"x".repeat(43)}` });
    const revoked = await raw("get_overview", { budget: "shared" });
    assert.match(revoked.text, /npm run setup/);
    for (const s of [keys.mine, keys.shared, "file-pw", "x".repeat(43)]) for (const t of [locked.text, revoked.text, stderr]) assert.ok(!t.includes(s));
    assert.equal(stderr, "");
    assert.deepEqual(protocolErrors, []);
    assert.deepEqual(copies(), []);
  });
} else test("tools against a test server", { skip }, () => {});
