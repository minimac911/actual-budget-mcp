import fs from "node:fs";
import path from "node:path";
import * as actual from "@actual-app/api";
import type { Config } from "./config.ts";
import { type Budget, findBudget, getUnlock } from "./secrets.ts";

// The library logs budget details to the console even when asked not to. Stdout also
// carries the MCP protocol, so our own output uses process.stdout/stderr directly.
for (const m of ["log", "info", "debug", "warn", "error", "group", "groupEnd", "trace"] as const) console[m] = () => {};

/** The only library methods the rest of the code can reach. All of them only read. */
export const reader = {
  getAccounts: actual.getAccounts,
  getAccountBalance: actual.getAccountBalance,
  getCategoryGroups: actual.getCategoryGroups,
  getBudgetMonth: actual.getBudgetMonth,
  getCategoryTemplateAmount: actual.getCategoryTemplateAmount,
  aqlQuery: actual.aqlQuery,
  q: actual.q,
};
export type Reader = typeof reader;

/** How long a budget stays open after the last request. Changed only by tests. */
export const idle = { ms: 2 * 60_000 };

type Connection = { dir: string; closeBudget: () => Promise<unknown> };
type Session = Connection & { config: Config; budget: Budget; lastUsed: number };

let queue: Promise<unknown> = Promise.resolve();
let closing = false;
let session: Session | null = null;

/** The library holds one open budget per process, so jobs run one at a time. */
function enqueue<T>(job: () => Promise<T>): Promise<T> {
  const result = queue.then(() => {
    if (closing) throw new Error("The server is closing.");
    return job();
  });
  queue = result.catch(() => {});
  return result;
}

function explain(error: unknown, secrets: (string | undefined)[]): Error {
  const { code, message } = error as { code?: string; message?: string };
  if (code === "token-expired" || code === "unauthorized")
    return new Error("Actual rejected the API key. The user can create a new one in Actual and run: npm run setup <name>");
  if (code === "network-failure") return new Error("Could not reach the Actual server.");
  let text = message || "Unknown error";
  for (const s of secrets) if (s) text = text.replaceAll(s, "[hidden]");
  return Object.assign(new Error(text), { code });
}

const remove = (dir: string) => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });

async function connect(config: Config, key: string): Promise<Connection> {
  fs.mkdirSync(config.dataDir, { recursive: true });
  const dir = fs.mkdtempSync(path.join(config.dataDir, `${process.pid}-`));
  try {
    const lib = await actual.init({ dataDir: dir, serverURL: config.serverUrl, sessionToken: key, verbose: false });
    // Not the library's shutdown(): that syncs once more, and there is never anything to send.
    return { dir, closeBudget: () => lib.send("close-budget") };
  } catch (error) {
    remove(dir);
    throw error;
  }
}

async function disconnect(c: Connection) {
  await c.closeBudget().catch(() => {});
  remove(c.dir);
}

async function endSession() {
  const ending = session;
  session = null;
  if (ending) await disconnect(ending);
}

/** One-off work for the terminal commands: connect, run, disconnect, delete. */
function once<T>(config: Config, key: string, job: () => Promise<T>, password?: string): Promise<T> {
  return enqueue(async () => {
    await endSession();
    try {
      const connection = await connect(config, key);
      try {
        return await job();
      } finally {
        await disconnect(connection);
      }
    } catch (error) {
      throw explain(error, [key, password]);
    }
  });
}

export const remoteBudgets = (config: Config, key: string) => once(config, key, () => actual.getBudgets());

export const openOnce = <T>(config: Config, budget: Budget, password: string | undefined, job: (r: Reader) => Promise<T>) =>
  once(
    config,
    budget.key,
    async () => {
      await actual.downloadBudget(budget.syncId, { password });
      return job(reader);
    },
    password,
  );

/** Entry point for tools. The budget stays open for a while, and is synced before each request. */
export function readBudget<T>(config: Config, name: string, job: (reader: Reader) => Promise<T>): Promise<T> {
  return enqueue(async () => {
    const budget = findBudget(config.serverUrl, name);
    const unlocked = getUnlock(config.serverUrl, budget.syncId);
    if (!unlocked) {
      await endIfStale();
      throw new Error(`"${name}" is locked. Ask the user to run this in a terminal: npm run unlock "${name}"`);
    }
    try {
      const reusable = session?.budget.syncId === budget.syncId && session.budget.key === budget.key;
      if (!reusable || !(await actual.sync().then(() => true, () => false))) {
        await endSession();
        const connection = await connect(config, budget.key);
        session = { ...connection, config, budget, lastUsed: Date.now() };
        try {
          await actual.downloadBudget(budget.syncId, { password: unlocked.password });
        } catch (error) {
          await endSession();
          throw error;
        }
      }
      return await job(reader);
    } catch (error) {
      throw explain(error, [budget.key, unlocked.password]);
    } finally {
      if (session) {
        session.lastUsed = Date.now();
        fs.utimesSync(session.dir, new Date(), new Date()); // tells removeLeftovers it is in use
      }
    }
  });
}

const isStale = (s: Session) =>
  Date.now() - s.lastUsed >= idle.ms || !getUnlock(s.config.serverUrl, s.budget.syncId);

async function endIfStale() {
  if (session && isStale(session)) await endSession();
}

/** Deletes the open copy now if its budget has been locked. */
export const closeIfLocked = () => enqueue(endIfStale);

// Also notices a lock made from the terminal, within a second.
let checking = false;
setInterval(() => {
  if (!session || checking || closing) return;
  checking = true;
  closeIfLocked()
    .catch(() => {})
    .finally(() => (checking = false));
}, 1000).unref();

/** Deletes copies left by processes that were force-stopped. */
export function removeLeftovers(config: Config) {
  if (!fs.existsSync(config.dataDir)) return;
  for (const name of fs.readdirSync(config.dataDir)) {
    const dir = path.join(config.dataDir, name);
    // Windows reuses process ids, so anything unused for 10 minutes counts as abandoned.
    const recent = Date.now() - fs.statSync(dir).mtimeMs < 10 * 60_000;
    if (recent && isRunning(Number.parseInt(name))) continue;
    remove(dir);
  }
}

function isRunning(pid: number) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
}

/** Refuses new work, gives the current request a moment to finish, and deletes the open copy. */
export async function close(graceMs = 1500) {
  closing = true;
  await Promise.race([queue.then(endSession).catch(() => {}), new Promise((r) => setTimeout(r, graceMs))]);
}
