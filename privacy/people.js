// The alias map: normalised real name -> stable alias. Shared globally across budgets and accounts.
import path from "node:path";
import crypto from "node:crypto";
import { readJSON, atomicWriteJSON, withFileLock } from "./store.js";
import { dataDir } from "./config.js";
import { SafeError } from "./safe-error.js";

export const PEOPLE_FILE = path.join(dataDir(), "people.json");

export const normalizeName = (name) =>
  (name ?? "").trim().replace(/\s+/g, " ").toLowerCase();

const isPlainObject = (v) =>
  v !== null && typeof v === "object" && !Array.isArray(v);

const empty = () => ({ people: {}, links: {} });

// Missing on first run -> create it, empty. Corrupt or unreadable -> error, never unmasked data.
export function load() {
  let raw;
  try {
    raw = readJSON(PEOPLE_FILE);
  } catch {
    throw new SafeError(
      "The privacy alias map is corrupt or unreadable. Fix or remove it, then try again.",
    );
  }
  if (raw === undefined) {
    const fresh = empty();
    atomicWriteJSON(PEOPLE_FILE, fresh);
    return fresh;
  }
  if (
    !isPlainObject(raw) ||
    !isPlainObject(raw.people) ||
    !isPlainObject(raw.links)
  )
    throw new SafeError(
      "The privacy alias map is corrupt or unreadable. Fix or remove it, then try again.",
    );
  return raw;
}

const canonicalOf = (store, norm) => store.links[norm] ?? norm;

// undefined | { number, alias, isBusiness, reviewed }
export function lookup(store, realName) {
  return store.people[canonicalOf(store, normalizeName(realName))];
}

const pad = (n) => String(n).padStart(3, "0");

// Finds or creates the alias for a real name, under the cross-process lock. Collision-retries on the
// random number; widens the range rather than ever reusing one.
export async function assignAlias(realName) {
  const norm = normalizeName(realName);
  return withFileLock(PEOPLE_FILE, () => {
    const store = load();
    const canon = canonicalOf(store, norm);
    const existing = store.people[canon];
    if (existing) return existing;
    const used = new Set(Object.values(store.people).map((p) => p.number));
    let range = 999;
    while (used.size >= range) range *= 10;
    let number;
    do {
      number = crypto.randomInt(1, range + 1);
    } while (used.has(number));
    const entry = { number, alias: `Person ${pad(number)}`, isBusiness: false, reviewed: false };
    store.people[canon] = entry;
    atomicWriteJSON(PEOPLE_FILE, store);
    return entry;
  });
}

export async function markBusiness(realName, isBusiness = true) {
  return withFileLock(PEOPLE_FILE, () => {
    const store = load();
    const canon = canonicalOf(store, normalizeName(realName));
    const entry = store.people[canon];
    if (!entry)
      throw new SafeError(`No alias found for "${realName}" yet.`);
    entry.isBusiness = isBusiness;
    entry.reviewed = true;
    atomicWriteJSON(PEOPLE_FILE, store);
    return entry;
  });
}

export async function markReviewed(realName) {
  return withFileLock(PEOPLE_FILE, () => {
    const store = load();
    const canon = canonicalOf(store, normalizeName(realName));
    const entry = store.people[canon];
    if (!entry)
      throw new SafeError(`No alias found for "${realName}" yet.`);
    entry.reviewed = true;
    atomicWriteJSON(PEOPLE_FILE, store);
    return entry;
  });
}

// Links a variant spelling to an existing canonical name. Manual only; never fuzzy-merged automatically.
export async function linkVariant(variantName, canonicalName) {
  return withFileLock(PEOPLE_FILE, () => {
    const store = load();
    const variant = normalizeName(variantName);
    const canonical = canonicalOf(store, normalizeName(canonicalName));
    if (!store.people[canonical])
      throw new SafeError(`No alias found for "${canonicalName}" yet.`);
    if (store.people[variant])
      throw new SafeError(
        `"${variantName}" already has its own alias. Remove it from the alias map first if you want to merge it.`,
      );
    store.links[variant] = canonical;
    atomicWriteJSON(PEOPLE_FILE, store);
    return store.people[canonical];
  });
}

export function listUnreviewed(store) {
  return Object.entries(store.people)
    .filter(([, p]) => !p.reviewed)
    .map(([name, p]) => ({ name, ...p }));
}
