import { test } from "node:test";
import assert from "node:assert/strict";
import { maskRow, maskRows, filterTransactions, groupSpending } from "./apply.js";

// A hand-rolled mask: acc-2 is masked, "LEAKPERSON" already has an alias from elsewhere,
// account acc-3 has a structural alias (it's a transfer target that names someone).
function fakeMask() {
  const aliased = { "leakperson": "Person 007" };
  return {
    isMasked: (id) => id === "acc-2",
    displayAccount: (id, real) => (id === "acc-3" ? "Family Card" : real),
    displayCategory: (id, real) => real,
    displayGroup: (id, real) => real,
    async displayPayee(accountId, real) {
      const key = (real ?? "").trim().toLowerCase();
      if (aliased[key]) return { text: aliased[key], omitNotes: true };
      if (accountId !== "acc-2") return { text: real, omitNotes: false };
      return { text: "Person 099", omitNotes: true };
    },
  };
}

const row = (overrides) => ({
  id: "t1",
  date: "2026-01-05",
  amount: -1000,
  notes: "a note",
  cleared: true,
  account: "Everyday",
  accountId: "acc-1",
  offbudget: false,
  payee: "Some Payee",
  transfer: undefined,
  category: "Groceries",
  categoryId: "cat-1",
  group: "Household",
  groupId: "grp-1",
  income: false,
  ...overrides,
});

test("maskRow: unmasked account, unknown payee, passes through unchanged", async () => {
  const view = await maskRow(row({}), fakeMask());
  assert.equal(view.payee, "Some Payee");
  assert.equal(view.notes, "a note");
});

test("maskRow: masked account aliases the payee and omits notes", async () => {
  const view = await maskRow(row({ accountId: "acc-2", payee: "Brand New" }), fakeMask());
  assert.equal(view.payee, "Person 099");
  assert.equal(view.notes, undefined);
});

test("maskRow: a payee already aliased stays aliased even in an unmasked account", async () => {
  const view = await maskRow(row({ accountId: "acc-1", payee: "LeakPerson" }), fakeMask());
  assert.equal(view.payee, "Person 007");
  assert.equal(view.notes, undefined);
});

test("maskRow: a transfer shows the other account's alias, never a person alias", async () => {
  const view = await maskRow(
    row({ accountId: "acc-2", payee: "Family Card", transfer: "acc-3", notes: "transfer note" }),
    fakeMask(),
  );
  assert.equal(view.payee, "Family Card");
  assert.equal(view.notes, undefined); // still omitted: the transaction's own account (acc-2) is masked
  assert.equal(view.transfer, "acc-3"); // stays recognisable as a transfer
});

test("maskRow: a transfer out of an unmasked account keeps its notes", async () => {
  const view = await maskRow(
    row({ accountId: "acc-1", payee: "Family Card", transfer: "acc-3", notes: "keep me" }),
    fakeMask(),
  );
  assert.equal(view.notes, "keep me");
});

test("maskRows handles every split part of a transaction independently", async () => {
  const splits = [
    row({ id: "s1", accountId: "acc-2", payee: "Split Payee A", amount: -500 }),
    row({ id: "s2", accountId: "acc-2", payee: "Split Payee A", amount: -500 }),
  ];
  const views = await maskRows(splits, fakeMask());
  assert.equal(views[0].payee, "Person 099");
  assert.equal(views[1].payee, "Person 099");
});

test("filterTransactions: a text search for a hidden real name or note matches nothing", async () => {
  const views = await maskRows(
    [row({ accountId: "acc-2", payee: "Hidden Real Name", notes: "hidden note contents" })],
    fakeMask(),
  );
  assert.equal(filterTransactions(views, { text: "Hidden Real Name" }).length, 0);
  assert.equal(filterTransactions(views, { text: "hidden note contents" }).length, 0);
  assert.equal(filterTransactions(views, { payee: "Hidden Real Name" }).length, 0);
});

test("filterTransactions: filtering by the alias (as the client sees it) finds the transaction", async () => {
  const views = await maskRows([row({ accountId: "acc-2", payee: "Someone" })], fakeMask());
  assert.equal(filterTransactions(views, { payee: "Person 099" }).length, 1);
});

test("groupSpending: groups by the masked payee, merging on alias not real name", async () => {
  const views = await maskRows(
    [
      row({ id: "a", accountId: "acc-2", payee: "Same Person", amount: -1000 }),
      row({ id: "b", accountId: "acc-2", payee: "Same Person", amount: -500 }),
    ],
    fakeMask(),
  );
  const { list } = groupSpending(views, "payee");
  assert.equal(list.length, 1);
  assert.equal(list[0].name, "Person 099");
  assert.equal(list[0].cents, 1500);
});

test("groupSpending: excludes off-budget, income, and uncategorised transfers", async () => {
  const views = await maskRows(
    [
      row({ id: "a", offbudget: true, amount: -100 }),
      row({ id: "b", income: true, amount: -100 }),
      row({ id: "c", transfer: "acc-3", category: null, categoryId: null, amount: -100 }),
      row({ id: "d", amount: -200 }),
    ],
    fakeMask(),
  );
  const { spend } = groupSpending(views, "category");
  assert.equal(spend.length, 1);
  assert.equal(spend[0].id, "d");
});
