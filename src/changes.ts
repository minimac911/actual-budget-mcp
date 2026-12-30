// Previews, applying and undo. Nothing is written except from a preview kept here.
import { randomUUID } from "node:crypto";
import { type Reader, readBudget, writeBudget, type Writer } from "./actual.ts";
import type { Config } from "./config.ts";

export const MAX_ITEMS = 25;
const MAX_DAYS = 7;
/** How long a preview can be applied. Changed only by tests. */
export const expiry = { ms: 10 * 60_000 };

type State = {
  amount: number;
  date: string;
  account: string;
  schedule: string | null;
  category: string | null;
  payee: string | null;
  transfer_id: string | null;
  notes: string | null;
};
type Field = "category" | "payee" | "transfer_id" | "notes";
type Side = { id: string; before: State; after: Partial<Pick<State, Field>> };
type Kind = "categorise" | "transfer";
type Item = { kind: Kind; sides: Side[] };
type Preview = { syncId: string; items: Item[]; summary: string; undo: boolean; created: number };

// ponytail: kept in memory, so previews and undos are lost when the server closes.
const previews = new Map<string, Preview>();

const rows = async (r: Reader, query: ReturnType<Reader["q"]>) => ((await r.aqlQuery(query)) as { data: any[] }).data;

async function transactions(r: Reader, filter: object = {}) {
  const found = await rows(r, r.q("transactions").filter(filter as any).select("*").options({ splits: "all" }));
  return new Map(found.map((t) => [t.id as string, t]));
}

const stateOf = (t: any): State => ({
  amount: t.amount,
  date: t.date,
  account: t.account,
  schedule: t.schedule ?? null,
  category: t.category ?? null,
  payee: t.payee ?? null,
  transfer_id: t.transfer_id ?? null,
  notes: t.notes ?? null,
});

const matches = (t: any, expected: State) => {
  if (!t) return false;
  const now = stateOf(t);
  return (Object.keys(expected) as (keyof State)[]).every((k) => now[k] === expected[k]);
};

async function names(r: Reader) {
  const byId = async (table: "accounts" | "categories" | "payees", fields: string[]) =>
    new Map((await rows(r, r.q(table).select(fields))).map((x) => [x.id as string, x]));
  return {
    accounts: await byId("accounts", ["id", "name", "offbudget", "closed"]),
    categories: await byId("categories", ["id", "name"]),
    payees: await byId("payees", ["id", "name", "transfer_acct"]),
  };
}
type Names = Awaited<ReturnType<typeof names>>;

const money = (amount: number) => (amount / 100).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function describe(n: Names, side: Side) {
  const show = (s: State) => ({
    category: s.category && (n.categories.get(s.category)?.name ?? s.category),
    payee: s.payee && (n.payees.get(s.payee)?.name || n.accounts.get(n.payees.get(s.payee)?.transfer_acct)?.name || s.payee),
    notes: s.notes,
    linked: !!s.transfer_id,
  });
  const before = show(side.before);
  const after = show({ ...side.before, ...side.after });
  const changes = Object.fromEntries(
    (Object.keys(before) as (keyof typeof before)[])
      .filter((k) => before[k] !== after[k])
      .map((k) => [k, { from: before[k], to: after[k] }]),
  );
  const { amount, date, account } = side.before;
  return { id: side.id, date, account: n.accounts.get(account)?.name, amount: money(amount), payee: before.payee, notes: before.notes, changes };
}

function summarise(budget: string, items: Item[], undo: boolean) {
  const part = (kind: Kind, verb: string, noun: string) => {
    const found = items.filter((i) => i.kind === kind);
    if (!found.length) return [];
    const total = found.reduce((sum, i) => sum + Math.abs(i.sides[0].before.amount), 0);
    return [`${verb} ${found.length} ${noun}${found.length > 1 ? "s" : ""} (${money(total)})`];
  };
  const parts = undo
    ? [...part("categorise", "restore the category of", "transaction"), ...part("transfer", "restore", "transfer pair")]
    : [...part("categorise", "categorise", "transaction"), ...part("transfer", "link", "transfer")];
  const text = `${undo ? "Undo: " : ""}${parts.join(" and ")} in ${budget}`;
  return text[0].toUpperCase() + text.slice(1);
}

function store(syncId: string, budget: string, items: Item[], undo: boolean) {
  const preview_id = randomUUID();
  const summary = summarise(budget, items, undo);
  previews.set(preview_id, { syncId, items, summary, undo, created: Date.now() });
  return { preview_id, summary };
}

/** A transaction that names another account but has no other side: writing it would make Actual add one. */
const halfTransfer = (n: Names, t: any) => !t.transfer_id && !!n.payees.get(t.payee)?.transfer_acct;

async function categoriseProblem(r: Reader, n: Names, t: any, category: string) {
  if (!t) return "does not exist";
  if (!n.categories.has(category)) return "the category does not exist";
  if (t.category) return "already has a category";
  if (t.is_parent) return "is the parent of a split";
  const account = n.accounts.get(t.account);
  if (account?.offbudget) return "is in an off-budget account";
  if (halfTransfer(n, t)) return "has a transfer payee but no linked side; fix it in Actual";
  if (t.transfer_id) {
    const other = (await transactions(r, { id: t.transfer_id })).get(t.transfer_id);
    if (!other || !n.accounts.get(other.account)?.offbudget) return "is a transfer between budget accounts";
    // Actual rewrites the other side's note and schedule when this side is updated.
    if ((other.notes ?? null) !== (t.notes ?? null) || (other.schedule ?? null) !== (t.schedule ?? null))
      return "is a transfer whose two sides have different notes or schedules";
  }
}

const daysApart = (a: string, b: string) => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;

function pairProblem(n: Names, a: any, b: any) {
  if (!a || !b) return "a transaction does not exist";
  if (a.account === b.account) return "both are in the same account";
  if (n.accounts.get(a.account)?.closed || n.accounts.get(b.account)?.closed) return "an account is closed";
  if (a.amount !== -b.amount) return "the amounts are not exactly opposite";
  if (daysApart(a.date, b.date) > MAX_DAYS) return `the dates are more than ${MAX_DAYS} days apart`;
  if (a.transfer_id || b.transfer_id) return "a side is already linked";
  if (a.is_parent || a.is_child || b.is_parent || b.is_child) return "a side is part of a split";
  if (halfTransfer(n, a) || halfTransfer(n, b)) return "a side has a transfer payee but no linked side; fix it in Actual";
  if ((a.schedule ?? null) !== (b.schedule ?? null)) return "the sides have different schedules; link them in Actual";
}

function link(n: Names, a: any, b: any): Item {
  const texts = [...new Set([a.notes, b.notes].filter(Boolean))];
  const notes = texts.length ? texts.join(" | ") : null;
  const sameType = !!n.accounts.get(a.account)!.offbudget === !!n.accounts.get(b.account)!.offbudget;
  const side = (t: any, other: any): Side => ({
    id: t.id,
    before: stateOf(t),
    after: {
      payee: [...n.payees.values()].find((p) => p.transfer_acct === other.account)!.id,
      transfer_id: other.id,
      category: sameType ? null : (t.category ?? null),
      notes,
    },
  });
  return { kind: "transfer", sides: [side(a, b), side(b, a)] };
}

/** Other transactions that could be paired with `t` instead of `partner`. */
async function alternatives(r: Reader, n: Names, t: any, partner: any) {
  const found = await transactions(r, { amount: -t.amount, transfer_id: null });
  return [...found.values()]
    .filter((o) => o.id !== partner.id && o.id !== t.id && !pairProblem(n, t, o))
    .map((o) => ({ id: o.id, date: o.date, account: n.accounts.get(o.account)?.name }));
}

export function previewChanges(
  config: Config,
  budgetName: string,
  categorise: { transaction: string; category: string }[],
  transfers: { first: string; second: string }[],
) {
  const count = categorise.length + transfers.length;
  if (!count) throw new Error("Nothing to preview.");
  if (count > MAX_ITEMS) throw new Error(`At most ${MAX_ITEMS} items per preview, got ${count}. Split them into smaller previews.`);
  return readBudget(config, budgetName, async (r, budget) => {
    const ids = [...categorise.map((c) => c.transaction), ...transfers.flatMap((p) => [p.first, p.second])];
    const found = await transactions(r, { id: { $oneof: ids } });
    const n = await names(r);
    const problems: string[] = [];
    const items: Item[] = [];
    const possible: object[][] = [];
    const used = new Set<string>();
    const repeated = (...list: string[]) => list.some((id) => used.has(id) || !used.add(id));
    for (const { transaction, category } of categorise) {
      const t = found.get(transaction);
      const problem = repeated(transaction) ? "is listed twice" : await categoriseProblem(r, n, t, category);
      if (problem) problems.push(`${transaction}: ${problem}`);
      else {
        items.push({ kind: "categorise", sides: [{ id: transaction, before: stateOf(t), after: { category } }] });
        possible.push([]);
      }
    }
    for (const { first, second } of transfers) {
      const [a, b] = [found.get(first), found.get(second)];
      const problem = repeated(first, second) ? "a transaction is listed twice" : pairProblem(n, a, b);
      if (problem) problems.push(`${first} + ${second}: ${problem}`);
      else {
        items.push(link(n, a, b));
        possible.push([...(await alternatives(r, n, a, b)), ...(await alternatives(r, n, b, a))]);
      }
    }
    if (problems.length) throw new Error(`No preview was made.\n${problems.join("\n")}`);
    return {
      ...store(budget.syncId, budget.name, items, false),
      expires_in_minutes: expiry.ms / 60_000,
      items: items.map((item, i) => ({
        number: i + 1,
        kind: item.kind,
        transactions: item.sides.map((s) => describe(n, s)),
        ...(possible[i].length ? { other_possible_matches: possible[i] } : {}),
      })),
    };
  });
}

const fingerprint = (all: Map<string, any>) =>
  JSON.stringify([...all.values()].map((t) => [t.id, t.amount, t.date, t.account]).sort());

const fieldsOf = (kind: Kind): Field[] => (kind === "categorise" ? ["category"] : ["category", "payee", "transfer_id", "notes"]);
const pick = (kind: Kind, from: Partial<State>) =>
  Object.fromEntries(fieldsOf(kind).map((f) => [f, from[f] ?? null])) as Side["after"];
const expected = (side: Side): State => ({ ...side.before, ...side.after });

async function apply(r: Reader, w: Writer, previewId: string, preview: Preview, budgetName: string) {
  const current = await transactions(r);
  const changed = preview.items.flatMap((item, i) =>
    item.sides.every((s) => matches(current.get(s.id), s.before)) ? [] : [i + 1],
  );
  if (changed.length)
    throw new Error(`Nothing was written: item ${changed.join(", ")} changed since the preview. Make a new preview.`);
  const untouched = fingerprint(current);
  previews.delete(previewId); // single use, however the writing turns out

  let failed = false;
  try {
    for (const item of preview.items) for (const s of item.sides) await w.update(s.id, pick(item.kind, expected(s)));
    await w.sync();
  } catch {
    failed = true;
    try {
      await w.reload();
    } catch {
      throw new Error(
        "The connection was lost while applying, and the server could not be reached to check. Some changes may have been saved. Look in Actual, or query these transactions later.",
      );
    }
  }

  const now = await transactions(r);
  const saved: number[] = [];
  const notSaved: number[] = [];
  const reverse: Item[] = [];
  preview.items.forEach((item, i) => {
    (item.sides.every((s) => matches(now.get(s.id), expected(s))) ? saved : notSaved).push(i + 1);
    if (item.sides.every((s) => matches(now.get(s.id), s.before)) || !item.sides.every((s) => now.has(s.id))) return;
    reverse.push({
      kind: item.kind,
      sides: item.sides.map((s) => ({ id: s.id, before: stateOf(now.get(s.id)), after: pick(item.kind, s.before) })),
    });
  });
  const unexpected = fingerprint(now) !== untouched;
  return {
    success: !failed && !notSaved.length && !unexpected,
    saved_items: saved,
    not_saved_items: notSaved,
    ...(failed ? { problem: "Sending the changes failed. The budget was downloaded again to check what was saved." } : {}),
    ...(unexpected ? { warning: "The list of transactions, amounts, dates or accounts changed while applying. Check in Actual." } : {}),
    ...(reverse.length ? { undo: store(preview.syncId, budgetName, reverse, !preview.undo) } : {}),
  };
}

export function applyChanges(config: Config, budgetName: string, previewId: string, summary: string) {
  return writeBudget(config, budgetName, async (r, w, budget) => {
    const preview = previews.get(previewId);
    if (!preview || preview.syncId !== budget.syncId)
      throw new Error("Nothing was written: there is no such preview for this budget, or it was already applied.");
    if (summary !== preview.summary)
      throw new Error("Nothing was written: the summary does not match the preview. Copy it exactly.");
    // Undos do not expire. An undo of an undo is an ordinary change and keeps the same rule.
    if (!preview.undo && Date.now() - preview.created > expiry.ms) {
      previews.delete(previewId);
      throw new Error("Nothing was written: the preview expired. Make a new one.");
    }
    return apply(r, w, previewId, preview, budget.name);
  });
}
