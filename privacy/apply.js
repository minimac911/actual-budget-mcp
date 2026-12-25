// Pure transaction-row logic: applying masks, filtering, and grouping for get_transactions and
// get_spending. Kept free of any Actual API import so it can be unit-tested with fake rows.
export const has = (value, text) =>
  (value ?? "").toLowerCase().includes(text.toLowerCase());

// The one place every transaction row passes through before matching filters or leaving budget.js.
// A transfer's "payee" is the other account, so it gets the account alias, never a person alias.
export async function maskRow(t, mask) {
  const account = mask.displayAccount(t.accountId, t.account);
  const category = mask.displayCategory(t.categoryId, t.category);
  const group = mask.displayGroup(t.groupId, t.group);
  let payee = t.payee,
    omitNotes = false;
  if (t.transfer) {
    payee = mask.displayAccount(t.transfer, t.payee);
    omitNotes = mask.isMasked(t.accountId);
  } else {
    ({ text: payee, omitNotes } = await mask.displayPayee(t.accountId, t.payee));
  }
  return {
    ...t,
    account,
    category,
    group,
    payee,
    notes: omitNotes ? undefined : t.notes,
  };
}

export const maskRows = (rows, mask) => Promise.all(rows.map((t) => maskRow(t, mask)));

// Filters already-masked rows. Matching happens only against what the client can see, so a text
// filter can never confirm the presence of a hidden name or note.
export function filterTransactions(
  views,
  { account, category, payee, text, minAmount, maxAmount, uncategorised },
) {
  return views.filter(
    (t) =>
      (!account || has(t.account, account)) &&
      (!category || has(t.category, category)) &&
      (!payee || has(t.payee, payee)) &&
      (!text || has(t.notes, text) || has(t.payee, text)) &&
      (minAmount === undefined || t.amount >= minAmount * 100) &&
      (maxAmount === undefined || t.amount <= maxAmount * 100) &&
      (!uncategorised || (!t.category && !t.transfer && !t.offbudget)),
  );
}

// Leaves out off-budget accounts, income, and transfers that have no category. Groups on the
// already-masked fields, so grouping by payee merges on alias, never on the real name.
export function groupSpending(views, groupBy) {
  const spend = views.filter(
    (t) => !t.offbudget && !t.income && !(t.transfer && !t.category),
  );
  const key = {
    category: (t) =>
      t.category ? `${t.group}: ${t.category}` : "Uncategorised",
    group: (t) => t.group ?? "Uncategorised",
    payee: (t) => t.payee ?? "No payee",
    month: (t) => t.date.slice(0, 7),
  }[groupBy];
  const out = new Map();
  for (const t of spend) {
    const e = out.get(key(t)) ?? { cents: 0, count: 0 };
    e.cents -= t.amount;
    e.count++;
    out.set(key(t), e);
  }
  const list = [...out].map(([name, e]) => ({ name, cents: e.cents, count: e.count }));
  list.sort((a, b) =>
    groupBy === "month" ? a.name.localeCompare(b.name) : b.cents - a.cents,
  );
  return { spend, list };
}
