// Talks to Actual Budget. Mostly read functions of the official API; the one exception is setCategory.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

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
export const SETTINGS_FILE = path.join(here, "settings.json");
const DATA_ROOT = path.join(here, "data");
const DATA_DIR = path.join(DATA_ROOT, String(process.pid)); // each running copy gets its own folder
const SYNC_EVERY_MS = 60_000;
const ANSWER_WAIT_MS = 45_000; // reply before Claude gives up on the request; the window stays open

export function readSettings() {
  if (!fs.existsSync(SETTINGS_FILE))
    throw new Error("settings.json is missing. Run: node setup.js");
  const s = JSON.parse(
    fs.readFileSync(SETTINGS_FILE, "utf8").replace(/^\uFEFF/, ""),
  );
  if (!s.serverURL || !s.password || !s.owner || !s.budgets?.mine)
    throw new Error(
      "settings.json is from an older version or incomplete. Run: node setup.js",
    );
  if (!(s.lockAfterHours > 0 && s.lockAfterHours <= 24))
    throw new Error(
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

const label = (s, key) =>
  key === "mine" ? `${s.owner}'s budget` : "shared budget";

async function askAndUnlock(s, key) {
  let message = "";
  for (let attempt = 1; attempt <= 3; attempt++) {
    const password = await askPassword(label(s, key), message);
    if (!password)
      throw new Error(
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
  throw new Error(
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
    throw new Error(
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
      throw new Error(
        "A password window is open on the user's computer. Ask them to enter the password there, never in chat, and then to repeat their question.",
      );
  }
  return enqueue(async () => {
    await lockExpired();
    if (needsPassword && !unlocked.has(key))
      throw new Error("This budget is locked. Ask again to unlock it.");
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
    return {
      budget: label(s, key),
      ...(warning && { warning }),
      ...(await fn()),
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
  offbudget: "account.offbudget",
  payee: "payee.name",
  transfer: "payee.transfer_acct",
  category: "category.name",
  group: "category.group.name",
  income: "category.is_income",
};
const has = (value, text) =>
  (value ?? "").toLowerCase().includes(text.toLowerCase());

export async function accounts({ includeClosed = false } = {}) {
  const list = [];
  for (const a of await api.getAccounts()) {
    if (a.closed && !includeClosed) continue;
    list.push({
      name: a.name,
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

export async function budgetMonth({ month }) {
  const months = await api.getBudgetMonths();
  if (!months.includes(month))
    throw new Error(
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
        group: g.name,
        ...(g.is_income && { income: true }),
        categories: g.categories
          .filter((c) => !c.hidden)
          .map((c) =>
            c.received !== undefined
              ? { name: c.name, received: money(c.received) }
              : {
                  name: c.name,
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
  if (startDate > endDate) throw new Error("startDate is after endDate.");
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
}) {
  const all = await rows(
    inRange(startDate, endDate)
      .select(Object.entries(FIELDS).map(([k, v]) => ({ [k]: v })))
      .orderBy({ date: "desc" }),
  );
  const hit = all.filter(
    (t) =>
      (!account || has(t.account, account)) &&
      (!category || has(t.category, category)) &&
      (!payee || has(t.payee, payee)) &&
      (!text || has(t.notes, text) || has(t.payee, text)) &&
      (minAmount === undefined || t.amount >= minAmount * 100) &&
      (maxAmount === undefined || t.amount <= maxAmount * 100) &&
      (!uncategorised || (!t.category && !t.transfer && !t.offbudget)),
  );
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

export async function setCategory({ id, category }) {
  const cats = await api.getCategories();
  const match = cats.find((c) => c.name.toLowerCase() === category.toLowerCase());
  if (!match)
    throw new Error(
      `No category named "${category}". Available: ${cats.map((c) => c.name).join(", ")}.`,
    );
  await api.updateTransaction(id, { category: match.id });
  return { status: `Set category to "${match.name}".` };
}

// Leaves out off-budget accounts, income, and transfers that have no category.
export async function spending({ startDate, endDate, groupBy = "category" }) {
  const all = await rows(
    inRange(startDate, endDate).select(
      Object.entries(FIELDS).map(([k, v]) => ({ [k]: v })),
    ),
  );
  const spend = all.filter(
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
  const list = [...out].map(([name, e]) => ({
    name,
    spent: money(e.cents),
    transactions: e.count,
  }));
  list.sort((a, b) =>
    groupBy === "month" ? a.name.localeCompare(b.name) : b.spent - a.spent,
  );
  return {
    startDate,
    endDate,
    totalSpent: money(-spend.reduce((s, t) => s + t.amount, 0)),
    note: "Net of refunds. Excludes income, off-budget accounts and plain transfers.",
    results: list,
  };
}
