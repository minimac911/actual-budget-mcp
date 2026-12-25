// Full-stack test of budget.js's tool functions, wired through the real masking layer, against an
// entirely fake Actual API (mocked below) and fake settings/privacy files in a throwaway temp dir.
// Never touches a real budget, real settings.json, or real privacy data.
import { test, mock } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "abmcp-budget-"));
process.env.ACTUAL_BUDGET_SETTINGS_FILE = path.join(tmp, "settings.json");
process.env.ACTUAL_BUDGET_PRIVACY_DIR = path.join(tmp, "privacy");

const SETTINGS = {
  owner: "TestOwner",
  serverURL: "https://fake.example.com",
  password: "fake-server-password",
  lockAfterHours: 12,
  budgets: {
    mine: { name: "Mine Budget", syncId: "sync-mine", locked: false },
    caitlyn: {
      name: "Caitlyn Budget",
      syncId: "sync-caitlyn",
      locked: false,
      label: "Caitlyn's budget",
    },
  },
};
fs.writeFileSync(process.env.ACTUAL_BUDGET_SETTINGS_FILE, JSON.stringify(SETTINGS));

const ACCOUNTS = [
  { id: "acc-1", name: "Everyday", offbudget: false, closed: false },
  { id: "acc-2", name: "Capitec work", offbudget: false, closed: false },
];
const GROUPS = [
  {
    id: "grp-1",
    name: "Household",
    is_income: false,
    hidden: false,
    categories: [{ id: "cat-1", name: "Groceries", hidden: false }],
  },
  {
    id: "grp-3",
    name: "Personal",
    is_income: false,
    hidden: false,
    categories: [{ id: "cat-3", name: "LEAKCATEGORY_GIFTS_FOR_SOMEONE", hidden: false }],
  },
];

const LEAK = {
  payeeMasked: "LEAKPAYEE_CAITLYN_SECRET",
  notesMasked: "LEAKNOTE_SECRET_DETAILS",
  notesCrossAccount: "LEAKNOTE_CROSSACCOUNT",
  notesTransferIn: "LEAKNOTE_TRANSFER_IN",
  splitPayee: "LEAKPAYEE_SPLIT_PERSON",
  splitNoteA: "LEAKNOTE_SPLIT_A",
  splitNoteB: "LEAKNOTE_SPLIT_B",
  categoryName: "LEAKCATEGORY_GIFTS_FOR_SOMEONE",
  internalError: "LEAK_INTERNAL_ERROR_DETAIL",
  payeeControl: "LEAKPAYEE_CONTROL_UNMASKED", // expected to appear - it's never in a masked context
};

const base = (overrides) => ({
  date: "2026-01-05",
  cleared: true,
  offbudget: false,
  income: false,
  transfer: undefined,
  category: "Groceries",
  categoryId: "cat-1",
  group: "Household",
  groupId: "grp-1",
  ...overrides,
});

const ROWS = [
  base({
    id: "t1",
    amount: -5000,
    notes: "a perfectly normal note",
    account: "Everyday",
    accountId: "acc-1",
    payee: LEAK.payeeControl,
  }),
  base({
    id: "t2",
    amount: -3000,
    notes: LEAK.notesMasked,
    account: "Capitec work",
    accountId: "acc-2",
    payee: LEAK.payeeMasked,
  }),
  base({
    id: "t3",
    amount: -1000,
    notes: LEAK.notesCrossAccount,
    account: "Everyday",
    accountId: "acc-1",
    payee: LEAK.payeeMasked, // same person, unmasked account: req3 cross-account propagation
  }),
  base({
    id: "t4",
    amount: -2000,
    notes: "transfer out of an unmasked account - notes stay visible",
    account: "Everyday",
    accountId: "acc-1",
    payee: "Capitec work",
    transfer: "acc-2",
    category: null,
    categoryId: null,
    group: null,
    groupId: null,
  }),
  base({
    id: "t5",
    amount: 2000,
    notes: LEAK.notesTransferIn,
    account: "Capitec work",
    accountId: "acc-2",
    payee: "Everyday",
    transfer: "acc-1",
    category: null,
    categoryId: null,
    group: null,
    groupId: null,
  }),
  base({
    id: "t6a",
    amount: -700,
    notes: LEAK.splitNoteA,
    account: "Capitec work",
    accountId: "acc-2",
    payee: LEAK.splitPayee,
  }),
  base({
    id: "t6b",
    amount: -300,
    notes: LEAK.splitNoteB,
    account: "Capitec work",
    accountId: "acc-2",
    payee: LEAK.splitPayee,
  }),
  base({
    id: "t7",
    amount: -400,
    notes: "gift note",
    account: "Everyday",
    accountId: "acc-1",
    payee: "Card Shop",
    category: LEAK.categoryName,
    categoryId: "cat-3",
    group: "Personal",
    groupId: "grp-3",
  }),
];

let failNextGetCategories = false;
const updateCalls = [];

const fakeApi = {
  q: () => {
    const builder = { filter: () => builder, select: () => builder, orderBy: () => builder };
    return builder;
  },
  aqlQuery: async () => ({ data: ROWS }),
  init: async () => {},
  shutdown: async () => {},
  downloadBudget: async () => {},
  sync: async () => {},
  getBudgets: async () => [],
  getAccounts: async () => ACCOUNTS,
  getAccountBalance: async (id) =>
    ROWS.filter((r) => r.accountId === id).reduce((s, r) => s + r.amount, 0),
  getBudgetMonths: async () => ["2026-01"],
  getBudgetMonth: async (month) => ({
    month,
    incomeAvailable: 0,
    lastMonthOverspent: 0,
    forNextMonth: 0,
    totalBudgeted: -1000,
    toBudget: 0,
    fromLastMonth: 0,
    totalIncome: 0,
    totalSpent: -400,
    totalBalance: 0,
    categoryGroups: GROUPS.map((g) => ({
      ...g,
      budgeted: 0,
      received: 0,
      balance: 0,
      categories: g.categories.map((c) => ({
        ...c,
        budgeted: 1000,
        spent: -400,
        balance: 600,
      })),
    })),
  }),
  getCategories: async () => {
    if (failNextGetCategories) {
      failNextGetCategories = false;
      throw new Error(LEAK.internalError);
    }
    return GROUPS.flatMap((g) => g.categories.map((c) => ({ ...c, group: g.id })));
  },
  getCategoryGroups: async () => GROUPS,
  updateTransaction: async (id, fields) => {
    updateCalls.push({ id, fields });
  },
};

mock.module("@actual-app/api", { exports: fakeApi });
mock.module("./ask-password.js", {
  exports: { askPassword: async () => { throw new Error("no locked budgets in this test"); } },
});

const budget = await import("./budget.js");
const config = await import("./privacy/config.js");
const people = await import("./privacy/people.js");

await config.init();
await config.setAccountMasked("caitlyn", "acc-2", true);
await config.setAlias("caitlyn", "categoryAliases", "cat-3", "Gift Fund");

const call = (budgetKey, fn) => budget.withBudget(budgetKey, (mask) => fn(mask));

const NEVER_LEAK = [
  LEAK.payeeMasked,
  LEAK.notesMasked,
  LEAK.notesCrossAccount,
  LEAK.notesTransferIn,
  LEAK.splitPayee,
  LEAK.splitNoteA,
  LEAK.splitNoteB,
  LEAK.categoryName,
  LEAK.internalError,
];

test("get_transactions: masked account aliases the payee and omits notes", async () => {
  const result = await call("caitlyn", (mask) =>
    budget.transactions({ startDate: "2026-01-01", endDate: "2026-01-31" }, mask),
  );
  const t2 = result.transactions.find((t) => t.id === "t2");
  assert.notEqual(t2.payee, LEAK.payeeMasked);
  assert.match(t2.payee, /^Person \d+$/);
  assert.equal(t2.notes, undefined);
});

test("get_transactions: the same person is aliased in an unmasked account too (req 3)", async () => {
  const result = await call("caitlyn", (mask) =>
    budget.transactions({ startDate: "2026-01-01", endDate: "2026-01-31" }, mask),
  );
  const t2 = result.transactions.find((t) => t.id === "t2");
  const t3 = result.transactions.find((t) => t.id === "t3");
  assert.equal(t3.payee, t2.payee);
  assert.equal(t3.notes, undefined);
});

test("get_transactions: split parts are both masked independently", async () => {
  const result = await call("caitlyn", (mask) =>
    budget.transactions({ startDate: "2026-01-01", endDate: "2026-01-31" }, mask),
  );
  const a = result.transactions.find((t) => t.id === "t6a");
  const b = result.transactions.find((t) => t.id === "t6b");
  assert.match(a.payee, /^Person \d+$/);
  assert.equal(a.payee, b.payee);
});

test("get_transactions: transfers stay recognisable on both legs", async () => {
  const result = await call("caitlyn", (mask) =>
    budget.transactions({ startDate: "2026-01-01", endDate: "2026-01-31" }, mask),
  );
  const out = result.transactions.find((t) => t.id === "t4");
  const into = result.transactions.find((t) => t.id === "t5");
  assert.equal(out.transfer, true);
  assert.equal(into.transfer, true);
  assert.equal(out.notes !== undefined, true); // unmasked account keeps its notes
  assert.equal(into.notes, undefined); // masked account omits them
});

test("get_transactions: a text/payee filter for the hidden real name or note finds nothing", async () => {
  const result = await call("caitlyn", (mask) =>
    budget.transactions(
      { startDate: "2026-01-01", endDate: "2026-01-31", text: LEAK.notesMasked },
      mask,
    ),
  );
  assert.equal(result.matched, 0);
  const byPayee = await call("caitlyn", (mask) =>
    budget.transactions(
      { startDate: "2026-01-01", endDate: "2026-01-31", payee: LEAK.payeeMasked },
      mask,
    ),
  );
  assert.equal(byPayee.matched, 0);
});

test("get_transactions: filtering by the alias itself (as Claude sees it) works", async () => {
  const first = await call("caitlyn", (mask) =>
    budget.transactions({ startDate: "2026-01-01", endDate: "2026-01-31" }, mask),
  );
  const alias = first.transactions.find((t) => t.id === "t2").payee;
  const filtered = await call("caitlyn", (mask) =>
    budget.transactions({ startDate: "2026-01-01", endDate: "2026-01-31", payee: alias }, mask),
  );
  assert.ok(filtered.transactions.some((t) => t.id === "t2"));
});

test("get_spending groupBy=payee merges on the alias, not the real name", async () => {
  const result = await call("caitlyn", (mask) =>
    budget.spending({ startDate: "2026-01-01", endDate: "2026-01-31", groupBy: "payee" }, mask),
  );
  const aliasRows = result.results.filter((r) => /^Person \d+$/.test(r.name));
  const combined = aliasRows.find((r) => r.transactions >= 2);
  assert.ok(combined, "expected the split transaction's two parts to merge under one alias");
});

test("list_accounts and get_budget_month apply the category/group alias", async () => {
  const month = await call("caitlyn", (mask) => budget.budgetMonth({ month: "2026-01" }, mask));
  const personalGroup = month.groups.find((g) => g.group === "Personal");
  assert.ok(personalGroup.categories.some((c) => c.name === "Gift Fund"));
  assert.equal(
    personalGroup.categories.some((c) => c.name === LEAK.categoryName),
    false,
  );
});

test("set_category: still works, matches an aliased category name, and writes the real id", async () => {
  const result = await call("caitlyn", (mask) =>
    budget.setCategory({ id: "t7", category: "Gift Fund" }, mask),
  );
  assert.equal(result.status, 'Set category to "Gift Fund".');
  assert.equal(updateCalls.at(-1).fields.category, "cat-3"); // the real id, never an alias
});

test("set_category: unknown category error lists display names, never the raw leaking one", async () => {
  await assert.rejects(
    () => call("caitlyn", (mask) => budget.setCategory({ id: "t7", category: "Nope" }, mask)),
    (e) => {
      assert.ok(e instanceof budget.SafeError);
      assert.ok(e.message.includes("Gift Fund"));
      assert.equal(e.message.includes(LEAK.categoryName), false);
      return true;
    },
  );
});

test("a validation error (SafeError) is passed through as-is by toClientMessage", async () => {
  await assert.rejects(
    () =>
      call("caitlyn", (mask) =>
        budget.transactions({ startDate: "2026-02-01", endDate: "2026-01-01" }, mask),
      ),
    (e) => {
      assert.ok(e instanceof budget.SafeError);
      assert.equal(budget.toClientMessage(e), "Actual Budget error: startDate is after endDate.");
      return true;
    },
  );
});

test("an unexpected error from the underlying API is genericised, never shown raw", async () => {
  failNextGetCategories = true;
  let caught;
  try {
    await call("caitlyn", (mask) => budget.setCategory({ id: "t7", category: "Gift Fund" }, mask));
  } catch (e) {
    caught = e;
  }
  assert.ok(caught);
  assert.equal(caught instanceof budget.SafeError, false);
  const message = budget.toClientMessage(caught);
  assert.equal(message.includes(LEAK.internalError), false);
  assert.match(message, /^Actual Budget error\. This has been kept generic/);
});

test("the unmasked budget behaves as before for a payee never seen in a masked context", async () => {
  const result = await call("mine", (mask) =>
    budget.transactions({ startDate: "2026-01-01", endDate: "2026-01-31" }, mask),
  );
  const control = result.transactions.find((t) => t.id === "t1");
  assert.equal(control.payee, LEAK.payeeControl);
  assert.equal(control.notes, "a perfectly normal note");
});

test("console logging is fully silenced, so nothing it's given can ever leak to a log file", () => {
  const original = process.stdout.write;
  const captured = [];
  process.stdout.write = (chunk) => {
    captured.push(String(chunk));
    return true;
  };
  try {
    console.log("LEAK_SHOULD_NEVER_PRINT", { notes: LEAK.notesMasked });
    console.error("LEAK_SHOULD_NEVER_PRINT_EITHER");
  } finally {
    process.stdout.write = original;
  }
  assert.equal(captured.length, 0);
});

test("leak sweep: none of the planted secrets appear anywhere in any tool's output or errors", async () => {
  const outputs = [];
  outputs.push(
    await call("caitlyn", (mask) =>
      budget.transactions({ startDate: "2026-01-01", endDate: "2026-01-31" }, mask),
    ),
  );
  outputs.push(
    await call("caitlyn", (mask) =>
      budget.spending({ startDate: "2026-01-01", endDate: "2026-01-31", groupBy: "payee" }, mask),
    ),
  );
  outputs.push(await call("caitlyn", (mask) => budget.accounts({}, mask)));
  outputs.push(await call("caitlyn", (mask) => budget.budgetMonth({ month: "2026-01" }, mask)));

  try {
    await call("caitlyn", (mask) => budget.setCategory({ id: "t7", category: "Nope" }, mask));
  } catch (e) {
    outputs.push(budget.toClientMessage(e));
  }
  failNextGetCategories = true;
  try {
    await call("caitlyn", (mask) => budget.setCategory({ id: "t7", category: "Gift Fund" }, mask));
  } catch (e) {
    outputs.push(budget.toClientMessage(e));
  }

  const corpus = JSON.stringify(outputs);
  for (const secret of NEVER_LEAK) assert.equal(corpus.includes(secret), false, secret);
});
