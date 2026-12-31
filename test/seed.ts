// Fills an EMPTY throwaway Actual server with made-up budgets for the tests.
// Usage: node test/seed.ts http://127.0.0.1:5116 path/to/fixture.json
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as api from "@actual-app/api";

const [url, fixture] = process.argv.slice(2);
const SERVER_PASSWORD = "test-server-pw";
const FILE_PASSWORDS: Record<string, string | undefined> = { mine: "file-pw", shared: undefined, work: undefined, changes: undefined };

async function post(route: string, body: unknown, token = "") {
  const res = await fetch(url + route, {
    method: "POST",
    headers: { "content-type": "application/json", "x-actual-token": token },
    body: JSON.stringify(body),
  });
  const json: any = await res.json();
  if (!res.ok) throw new Error(`${route}: ${JSON.stringify(json)}`);
  return json.data;
}

await post("/account/bootstrap", { password: SERVER_PASSWORD });
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "abm-seed-"));
const lib = await api.init({ dataDir: dir, serverURL: url, password: SERVER_PASSWORD, verbose: false });
const send = lib.send as (name: string, args?: unknown) => Promise<any>;
const day = (d: number) => `${new Date().toISOString().slice(0, 7)}-0${d}`;

for (const [budgetName, filePassword] of Object.entries(FILE_PASSWORDS)) {
  await send("create-budget", { budgetName });
  const cheque = await api.createAccount({ name: "Cheque", offbudget: false }, 100000);
  const savings = await api.createAccount({ name: "Savings", offbudget: false }, 0);
  const group_id = await api.createCategoryGroup({ name: "Test group" });
  const category = (name: string) => api.createCategory({ name, group_id });
  const groceries = await category("Groceries");
  const investing = await category("Investing");
  const broken = await category("Broken");
  const auto = await category("Auto");
  await api.updateNote(groceries, "#template 500\nweekly shop");
  await api.updateNote(investing, "#template 200\n#goal 5000");
  await api.updateNote(broken, "#template nonsense here");
  await send("budget/set-category-automations", {
    categoriesWithTemplates: [{ id: auto, templates: [{ type: "simple", monthly: 75, directive: "template", priority: 0 }] }],
    source: "ui",
  });
  const toSavings = (await api.getPayees()).find((p) => p.transfer_acct === savings)!.id;
  await api.addTransactions(
    cheque,
    [
      { date: day(1), amount: -1250, payee_name: "Shop A", category: groceries },
      { date: day(2), amount: -3000, payee_name: "Shop B", category: groceries },
      { date: day(2), amount: -20000, payee_name: "Broker", category: investing },
      { date: day(3), amount: -5000, payee: toSavings },
    ],
    { runTransfers: true },
  );
  if (filePassword) await send("key-make", { password: filePassword });
  await api.sync();
  await send("upload-budget");
}

const ids: Record<string, { syncId: string; fileId: string }> = {};
for (const b of await api.getBudgets()) if (b.cloudFileId && b.groupId) ids[b.name] = { syncId: b.groupId, fileId: b.cloudFileId };
const { token } = await post("/account/login", { loginMethod: "password", password: SERVER_PASSWORD });
const makeKey = async (...names: string[]) =>
  (await post("/api-keys", { name: "mcp", fileIds: names.map((n) => ids[n].fileId) }, token)).key;
const keys = { mine: await makeKey("mine"), shared: await makeKey("shared"), both: await makeKey("mine", "shared"), changes: await makeKey("changes") };
fs.writeFileSync(fixture, JSON.stringify({ url, ids, keys }, null, 2));
await api.shutdown();
try {
  fs.rmSync(dir, { recursive: true, force: true });
} catch {
  // The library keeps a file open after creating several budgets. It is made-up data in the temp folder.
}
process.exit(0);
