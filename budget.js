// Talks to Actual Budget. Mostly read functions of the official API; the one exception is setCategory.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { SafeError, toClientMessage } from "./privacy/safe-error.js";
import { loadMaskContext } from "./privacy/mask.js";
import { maskRows, filterTransactions, groupSpending } from "./privacy/apply.js";

export { SafeError, toClientMessage };

// MCP uses stdout for its own messages, and Claude Desktop saves stderr to a log file.
// Actual's own logging is switched off so budget details end up in neither.
console.log =
  console.info =
  console.debug =
  console.warn =
  console.error =
    () => {};

const { askPassword } = await import("./ask-password.js");
const api = await import("@actual-app/api");
const { q } = api;

const here = path.dirname(fileURLToPath(import.meta.url));
// Override only exists so tests can point at a fixture file instead of the real settings.json.
export const SETTINGS_FILE =
  process.env.ACTUAL_BUDGET_SETTINGS_FILE ?? path.join(here, "settings.json");
const DATA_ROOT = path.join(here, "data");
const DATA_DIR = path.join(DATA_ROOT, String(process.pid)); // each running copy gets its own folder
const SYNC_EVERY_MS = 60_000;
const ANSWER_WAIT_MS = 45_000; // reply before Claude gives up on the request; the window stays open

export function readSettings() {
  if (!fs.existsSync(SETTINGS_FILE))
    throw new SafeError("settings.json is missing. Run: node setup.js");
  const s = JSON.parse(
    fs.readFileSync(SETTINGS_FILE, "utf8").replace(/^\uFEFF/, ""),
  );
  if (!s.serverURL || !s.password || !s.owner || !s.budgets?.mine)
    throw new SafeError(
      "settings.json is from an older version or incomplete. Run: node setup.js",
    );
  if (!(s.lockAfterHours > 0 && s.lockAfterHours <= 24))
    throw new SafeError(
      '"lockAfterHours" in settings.json must be between 0 and 24.',
    );
  return s;
}

const wipe = (dir) =>
  fs.rmSync(dir, {
    recursive: true,
    force: true,
    maxRetries: 5,
    retryDelay: 200,
  });
const isRunning = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
};

// Removes readable copies left behind by a crash or by an older version.
export function removeLeftovers() {
  if (!fs.existsSync(DATA_ROOT)) return;
  for (const name of fs.readdirSync(DATA_ROOT)) {
    if (
      /^\d+$/.test(name) &&
      Number(name) !== process.pid &&
      isRunning(Number(name))
    )
      continue;
    wipe(path.join(DATA_ROOT, name));
  }
}

// Actual opens one budget at a time. Each budget has its own folder, so locking one leaves the other alone.
const dirFor = (key) => path.join(DATA_DIR, key);
let current = null; // the budget Actual has open now
const unlocked = new Map(); // key -> { password, expiresAt }, in memory only
const lastSync = new Map();
const opening = new Map();
let started = false;
let queue = Promise.resolve();
const enqueue = (fn) => {
  const run = queue.then(fn);
  queue = run.catch(() => {});
  return run;
};

async function shut() {
  current = null;
  if (started) {
    started = false;
    try {
      await api.shutdown();
    } catch {}
  }
}
export async function connect({ serverURL, password }, key = "setup") {
  await shut();
  fs.mkdirSync(dirFor(key), { recursive: true });
  started = true;
  await api.init({ dataDir: dirFor(key), serverURL, password, verbose: false });
}
export const listBudgets = () => api.getBudgets();

export async function openBudget(settings, key, encryptionPassword) {
  try {
    await connect(settings, key);
    await api.downloadBudget(
      settings.budgets[key].syncId,
      encryptionPassword ? { password: encryptionPassword } : undefined,
    );
    lastSync.set(key, Date.now());
    current = key;
  } catch (e) {
    await lock(key);
    throw e;
  }
}

// Forgets the password and deletes the readable copy of one budget.
async function lock(key) {
  if (current === key || current === null) await shut();
  unlocked.delete(key);
  wipe(dirFor(key));
}
export async function close() {
  unlocked.clear();
  await shut();
  wipe(DATA_DIR);
}

export const label = (s, key) =>
  s.budgets[key]?.label ??
  (key === "mine"
    ? `${s.owner}'s budget`
    : key === "shared"
      ? "shared budget"
      : key);

async function askAndUnlock(s, key) {
  let message = "";
  for (let attempt = 1; attempt <= 3; attempt++) {
    const password = await askPassword(label(s, key), message);
    if (!password)
      throw new SafeError(
        "The password window was closed, so this budget is still locked. Do not retry unless the user asks.",
      );
    try {
      await openBudget(s, key, password);
      unlocked.set(key, {
        password,
        expiresAt: Date.now() + s.lockAfterHours * 3_600_000,
      });
      return;
    } catch (e) {
      if (
        !/decrypt|key|password/i.test(`${e.message} ${e.reason ?? ""}`) ||
        /invalid-password|network/i.test(e.message)
      )
        throw e;
      message = "That password did not work. Try again.";
    }
  }
  throw new SafeError(
    "Wrong password three times. This budget is still locked. Do not retry unless the user asks.",
  );
}

const expired = (key) =>
  unlocked.has(key) && Date.now() >= unlocked.get(key).expiresAt;
const lockExpired = async () => {
  for (const key of [...unlocked.keys()]) if (expired(key)) await lock(key);
};
// Checks the clock rather than one long timer, so sleep and hibernate count towards the limit.
setInterval(() => {
  if ([...unlocked.keys()].some(expired)) enqueue(lockExpired);
}, 15_000).unref();

export async function logOut({ budget } = {}) {
  const s = readSettings();
  const keys = Object.keys(s.budgets).filter(
    (k) => s.budgets[k].locked && (!budget || k === budget),
  );
  if (!keys.length)
    return {
      status: `The ${label(s, budget)} has no password, so there is nothing to log out of.`,
    };
  if (keys.some((k) => opening.has(k)))
    return { status: "The password window is open. Close it to stay locked." };
  return enqueue(async () => {
    const out = {};
    for (const k of keys) {
      out[label(s, k)] = unlocked.has(k)
        ? "Logged out. The local copy was deleted."
        : "Already logged out.";
      if (unlocked.has(k)) await lock(k);
    }
    return out;
  });
}

export async function status() {
  const s = readSettings();
  return Object.fromEntries(
    Object.entries(s.budgets).map(([k, b]) => [
      label(s, k),
      !b.locked
        ? "No password. Always available."
        : unlocked.has(k) && !expired(k)
          ? `Unlocked. Locks in ${Math.ceil((unlocked.get(k).expiresAt - Date.now()) / 60_000)} minutes.`
          : "Locked.",
    ]),
  );
}

// Runs one request at a time on the chosen budget, on fresh data, and only while it is unlocked.
export async function withBudget(key, fn) {
  const s = readSettings();
  if (!s.budgets[key])
    throw new SafeError(
      `The ${label(s, key)} is not set up here. Run: node setup.js`,
    );
  const needsPassword = s.budgets[key].locked;
  await enqueue(lockExpired);
  if (needsPassword && !unlocked.has(key)) {
    if (!opening.has(key)) {
      const p = enqueue(() => askAndUnlock(s, key)).finally(() =>
        opening.delete(key),
      );
      p.catch(() => {});
      opening.set(key, p);
    }
    let timer;
    const waited = new Promise((r) => {
      timer = setTimeout(r, ANSWER_WAIT_MS, "waiting");
    });
    const outcome = await Promise.race([opening.get(key), waited]);
    clearTimeout(timer);
    if (outcome === "waiting")
      throw new SafeError(
        "A password window is open on the user's computer. Ask them to enter the password there, never in chat, and then to repeat their question.",
      );
  }
  return enqueue(async () => {
    await lockExpired();
    if (needsPassword && !unlocked.has(key))
      throw new SafeError("This budget is locked. Ask again to unlock it.");
    let warning;
    if (current !== key) await openBudget(s, key, unlocked.get(key)?.password);
    else if (Date.now() - lastSync.get(key) > SYNC_EVERY_MS) {
      try {
        await api.sync();
        lastSync.set(key, Date.now());
      } catch (e) {
        warning = `Could not refresh from the server (${e.message}). Data is from ${new Date(lastSync.get(key)).toLocaleString()}.`;
      }
    }
    const realAccountIds = new Set((await api.getAccounts()).map((a) => a.id));
    const mask = loadMaskContext(key, realAccountIds);
    const warnings = [warning, mask.warning].filter(Boolean).join(" ");
    return {
      budget: label(s, key),
      ...(warnings && { warning: warnings }),
      ...(await fn(mask)),
    };
  });
}

// Actual stores money as whole cents.
const money = (n) => Math.round(n ?? 0) / 100;
const rows = async (query) => (await api.aqlQuery(query)).data;
const FIELDS = {
  id: "id",
  date: "date",
  amount: "amount",
  notes: "notes",
  cleared: "cleared",
  account: "account.name",
  accountId: "account.id",
  offbudget: "account.offbudget",
  payee: "payee.name",
  transfer: "payee.transfer_acct",
  category: "category.name",
  categoryId: "category.id",
  group: "category.group.name",
  groupId: "category.group",
  income: "category.is_income",
};
// For setup.js, which only needs a count and never shows account names to Claude.
export const openAccountCount = async () =>
  (await api.getAccounts()).filter((a) => !a.closed).length;

// For privacy-admin.js only: that tool runs locally, in your own terminal, and is allowed to see
// real names. These are never used on the path that answers Claude.
export const rawAccounts = () => api.getAccounts();
export const rawCategories = async () => {
  const groups = await api.getCategoryGroups();
  return groups.flatMap((g) =>
    (g.categories ?? []).map((c) => ({ ...c, groupId: g.id, groupName: g.name })),
  );
};

export async function accounts({ includeClosed = false } = {}, mask) {
  const list = [];
  for (const a of await api.getAccounts()) {
    if (a.closed && !includeClosed) continue;
    list.push({
      name: mask.displayAccount(a.id, a.name),
      balance: money(await api.getAccountBalance(a.id)),
      onBudget: !a.offbudget,
      ...(a.closed && { closed: true }),
    });
  }
  const sum = (l) =>
    money(l.reduce((t, a) => t + Math.round(a.balance * 100), 0));
  return {
    accounts: list,
    totalOnBudget: sum(list.filter((a) => a.onBudget)),
    totalAll: sum(list),
  };
}

export async function budgetMonth({ month }, mask) {
  const months = await api.getBudgetMonths();
  if (!months.includes(month))
    throw new SafeError(
      `No budget for ${month}. Available: ${months[0]} to ${months.at(-1)}.`,
    );
  const b = await api.getBudgetMonth(month);
  const totals = Object.fromEntries(
    Object.entries(b)
      .filter(([, v]) => typeof v === "number")
      .map(([k, v]) => [
        k,
        money(
          k === "totalSpent" ? -v : k === "totalBudgeted" ? Math.abs(v) : v,
        ),
      ]),
  );
  return {
    month,
    totals,
    groups: b.categoryGroups
      .filter((g) => !g.hidden)
      .map((g) => ({
        group: mask.displayGroup(g.id, g.name),
        ...(g.is_income && { income: true }),
        categories: g.categories
          .filter((c) => !c.hidden)
          .map((c) =>
            c.received !== undefined
              ? { name: mask.displayCategory(c.id, c.name), received: money(c.received) }
              : {
                  name: mask.displayCategory(c.id, c.name),
                  budgeted: money(c.budgeted),
                  spent: money(-c.spent),
                  balance: money(c.balance),
                  ...(c.balance < 0 && { overspent: true }),
                },
          ),
      })),
  };
}

const inRange = (startDate, endDate) => {
  if (startDate > endDate) throw new SafeError("startDate is after endDate.");
  return q("transactions").filter({
    $and: [{ date: { $gte: startDate } }, { date: { $lte: endDate } }],
  });
};

export async function transactions({
  startDate,
  endDate,
  account,
  category,
  payee,
  text,
  minAmount,
  maxAmount,
  uncategorised,
  limit = 100,
}, mask) {
  const all = await rows(
    inRange(startDate, endDate)
      .select(Object.entries(FIELDS).map(([k, v]) => ({ [k]: v })))
      .orderBy({ date: "desc" }),
  );
  const views = await maskRows(all, mask);
  const hit = filterTransactions(views, {
    account,
    category,
    payee,
    text,
    minAmount,
    maxAmount,
    uncategorised,
  });
  return {
    matched: hit.length,
    total: money(hit.reduce((s, t) => s + t.amount, 0)),
    ...(hit.length > limit && {
      note: `Showing the newest ${limit}. The total covers all ${hit.length}.`,
    }),
    transactions: hit.slice(0, limit).map((t) => ({
      id: t.id,
      date: t.date,
      amount: money(t.amount),
      payee: t.payee,
      category: t.category,
      account: t.account,
      ...(t.notes && { notes: t.notes }),
      ...(t.transfer && { transfer: true }),
      ...(!t.cleared && { uncleared: true }),
    })),
  };
}

export async function setCategory({ id, category }, mask) {
  const cats = await api.getCategories();
  const displayName = (c) => mask.displayCategory(c.id, c.name);
  const match = cats.find(
    (c) => displayName(c).toLowerCase() === category.toLowerCase(),
  );
  if (!match)
    throw new SafeError(
      `No category named "${category}". Available: ${cats.map(displayName).join(", ")}.`,
    );
  await api.updateTransaction(id, { category: match.id });
  return { status: `Set category to "${displayName(match)}".` };
}

// Leaves out off-budget accounts, income, and transfers that have no category.
export async function spending({ startDate, endDate, groupBy = "category" }, mask) {
  const all = await rows(
    inRange(startDate, endDate).select(
      Object.entries(FIELDS).map(([k, v]) => ({ [k]: v })),
    ),
  );
  const views = await maskRows(all, mask);
  const { spend, list } = groupSpending(views, groupBy);
  return {
    startDate,
    endDate,
    totalSpent: money(-spend.reduce((s, t) => s + t.amount, 0)),
    note: "Net of refunds. Excludes income, off-budget accounts and plain transfers.",
    results: list.map((e) => ({
      name: e.name,
      spent: money(e.cents),
      transactions: e.count,
    })),
  };
}
