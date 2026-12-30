import os from "node:os";
import { Entry, findCredentials } from "@napi-rs/keyring";

// Everything here lives in Windows Credential Manager, under a name that includes
// the server address, so a key saved for one server is never used with another.
//   "budget <name>"    the Sync ID and API key of a budget the user has set up
//   "unlock <sync id>" present while the budget is unlocked, with its file password
const service = (serverUrl: string) => `actual-budget-mcp ${new URL(serverUrl).origin}`;
const unlockAccount = (syncId: string) => `unlock ${syncId}`;

export type Budget = { name: string; syncId: string; key: string };

export function saveBudget(serverUrl: string, { name, syncId, key }: Budget) {
  const entry = new Entry(service(serverUrl), `budget ${name}`);
  // Windows can keep "Mine" beside "mine" and go on reading the older one, so remove every spelling first.
  while (entry.getPassword() !== null) entry.deletePassword();
  entry.setPassword(JSON.stringify({ syncId, key }));
}

export const listBudgets = (serverUrl: string): Budget[] =>
  findCredentials(service(serverUrl))
    .filter((c) => c.account.startsWith("budget "))
    .map((c) => ({ name: c.account.slice("budget ".length), ...JSON.parse(c.password) }))
    .sort((a, b) => a.name.localeCompare(b.name));

export function findBudget(serverUrl: string, name: string): Budget {
  const budgets = listBudgets(serverUrl);
  // Credential Manager ignores capitals, so "Mine" and "mine" are the same budget.
  const budget = budgets.find((b) => b.name.toLowerCase() === name.trim().toLowerCase());
  if (budget) return budget;
  const available = budgets.length ? ` Available: ${budgets.map((b) => b.name).join(", ")}.` : "";
  throw new Error(`"${name}" is not set up.${available} The user can add a budget in a terminal with: npm run setup <name>`);
}

const bootTime = () => Date.now() / 1000 - os.uptime();

export type Unlocked = { password?: string };

export function saveUnlock(serverUrl: string, syncId: string, password?: string, boot = bootTime()) {
  new Entry(service(serverUrl), unlockAccount(syncId)).setPassword(JSON.stringify({ boot, password }));
}

export function lock(serverUrl: string, syncId: string) {
  const entry = new Entry(service(serverUrl), unlockAccount(syncId));
  if (entry.getPassword() !== null) entry.deletePassword();
}

/** Returns null when locked. An unlock from before the last restart is deleted. */
export function getUnlock(serverUrl: string, syncId: string): Unlocked | null {
  const stored = new Entry(service(serverUrl), unlockAccount(syncId)).getPassword();
  if (stored === null) return null;
  try {
    const { boot, password } = JSON.parse(stored);
    if (Math.abs(boot - bootTime()) < 60) return { password };
  } catch {
    // unreadable entry: treat as expired
  }
  lock(serverUrl, syncId);
  return null;
}

/** Deletes every expired unlock. */
export function expireUnlocks(serverUrl: string) {
  for (const { account } of findCredentials(service(serverUrl))) {
    if (account.startsWith("unlock ")) getUnlock(serverUrl, account.slice("unlock ".length));
  }
}
