// Helper process: plays another device on the "changes" budget, and reports what it sees. Test server only.
// Usage: node test/other-device.ts <server url> <sync id> <result file> <JSON command>
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import * as api from "@actual-app/api";

const [serverURL, syncId, out, json] = process.argv.slice(2);
const command = JSON.parse(json);
for (const m of ["log", "info", "debug", "warn", "error", "group", "groupEnd", "trace"] as const) console[m] = () => {};
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "abm-"));
await api.init({ dataDir, serverURL, sessionToken: process.env.TEST_KEY!, verbose: false });
await api.downloadBudget(syncId);
const rows = async (table: string) =>
  ((await api.aqlQuery(api.q(table).select("*").options({ splits: "all" }))) as { data: any[] }).data.sort((a, b) => a.id.localeCompare(b.id));

if (command.setup) {
  const accounts = Object.fromEntries((await api.getAccounts()).map((a) => [a.name, a.id]));
  accounts.Invest = await api.createAccount({ name: "Invest", offbudget: true }, 0);
  const payees = await api.getPayees();
  const toSavings = payees.find((p) => p.transfer_acct === accounts.Savings)!.id;
  const groceries = (await api.getCategories()).find((c) => c.name === "Groceries")!.id;
  for (const [account, list] of Object.entries(command.setup as Record<string, any[]>)) {
    await api.addTransactions(
      accounts[account],
      list.map(({ category, toSavingsPayee, ...t }) => ({ ...t, ...(category ? { category: groceries } : {}), ...(toSavingsPayee ? { payee: toSavings } : {}) })),
      { runTransfers: false },
    );
  }
}
if (command.update) await api.updateTransaction(command.update.id, command.update.fields);
if (command.schedule) {
  const scheduleId = await api.createSchedule({ name: "Test schedule", date: command.schedule.date, amount: -8000, amountOp: "is", posts_transaction: false });
  await api.updateTransaction(command.schedule.id, { schedule: scheduleId });
}
await api.sync();

const budgetDir = fs.readdirSync(dataDir).find((d) => fs.existsSync(path.join(dataDir, d, "db.sqlite")))!;
const db = new DatabaseSync(path.join(dataDir, budgetDir, "db.sqlite"), { readOnly: true });
const messages = (db.prepare("SELECT count(*) AS n FROM messages_crdt").get() as { n: number }).n;
db.close();
fs.writeFileSync(
  out,
  JSON.stringify({
    transactions: await rows("transactions"),
    accounts: await rows("accounts"),
    categories: await rows("categories"),
    rules: await rows("rules"),
    messages,
  }),
);
await api.shutdown();
process.exit(0);
