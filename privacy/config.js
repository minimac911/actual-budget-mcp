// Which accounts are masked, and name aliases for accounts/categories/groups. Keyed by budget and by ID,
// so renaming an account or category doesn't silently switch its masking off.
import path from "node:path";
import { fileURLToPath } from "node:url";
import { readJSON, atomicWriteJSON, withFileLock } from "./store.js";

const here = path.dirname(fileURLToPath(import.meta.url));

export function dataDir() {
  // Override only exists so tests can point at a throwaway temp directory.
  if (process.env.ACTUAL_BUDGET_PRIVACY_DIR)
    return process.env.ACTUAL_BUDGET_PRIVACY_DIR;
  if (process.env.APPDATA)
    return path.join(process.env.APPDATA, "actual-budget-mcp-privacy");
  return path.join(here, "..", "privacy-data"); // gitignored fallback if APPDATA is unavailable
}

export const CONFIG_FILE = path.join(dataDir(), "config.json");

const isPlainObject = (v) =>
  v !== null && typeof v === "object" && !Array.isArray(v);

function validate(raw) {
  if (!isPlainObject(raw) || !isPlainObject(raw.budgets)) return null;
  for (const b of Object.values(raw.budgets)) {
    if (!isPlainObject(b)) return null;
    if (b.maskedAccountIds !== undefined && !Array.isArray(b.maskedAccountIds))
      return null;
    for (const field of ["accountAliases", "categoryAliases", "groupAliases"])
      if (b[field] !== undefined && !isPlainObject(b[field])) return null;
  }
  return raw;
}

// Never throws: a missing or unreadable file is reported the same way as a malformed one,
// so callers fail safe (mask everything) rather than crash.
export function load() {
  let raw;
  try {
    raw = readJSON(CONFIG_FILE);
  } catch {
    return { ok: false, reason: "unreadable" };
  }
  if (raw === undefined) return { ok: false, reason: "missing" };
  const data = validate(raw);
  return data ? { ok: true, data } : { ok: false, reason: "invalid" };
}

export function save(data) {
  atomicWriteJSON(CONFIG_FILE, data);
}

export function empty() {
  return { budgets: {} };
}

// admin-only mutators below: privacy-admin.js is the only caller.

async function mutate(fn) {
  return withFileLock(CONFIG_FILE, () => {
    const current = load();
    const data = current.ok ? current.data : empty();
    fn(data);
    save(data);
    return data;
  });
}

export const setAccountMasked = (budgetKey, accountId, masked) =>
  mutate((data) => {
    const b = (data.budgets[budgetKey] ??= {});
    const ids = new Set(b.maskedAccountIds ?? []);
    masked ? ids.add(accountId) : ids.delete(accountId);
    b.maskedAccountIds = [...ids];
  });

// field: "accountAliases" | "categoryAliases" | "groupAliases"
export const setAlias = (budgetKey, field, id, alias) =>
  mutate((data) => {
    const b = (data.budgets[budgetKey] ??= {});
    const map = (b[field] ??= {});
    if (alias) map[id] = alias;
    else delete map[id];
  });

export async function init() {
  const current = load();
  if (current.ok) throw new Error("A privacy config file already exists.");
  if (current.reason !== "missing")
    throw new Error(
      "A privacy config file exists but is invalid. Fix or remove it first.",
    );
  return withFileLock(CONFIG_FILE, () => {
    const data = empty();
    save(data);
    return data;
  });
}
