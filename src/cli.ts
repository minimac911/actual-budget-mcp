import readline from "node:readline";
import { Writable } from "node:stream";
import { close, openOnce, remoteBudgets, removeLeftovers } from "./actual.ts";
import { type Config, loadConfig } from "./config.ts";
import { expireUnlocks, findBudget, lock, saveBudget, saveUnlock } from "./secrets.ts";

const say = (text: string) => process.stdout.write(`${text}\n`);

function askHidden(prompt: string): Promise<string> {
  process.stdout.write(prompt);
  const mute = new Writable({ write: (_chunk, _enc, done) => done() });
  const rl = readline.createInterface({ input: process.stdin, output: mute, terminal: process.stdin.isTTY });
  return new Promise((resolve, reject) => {
    let answered = false;
    rl.once("line", (line) => {
      answered = true;
      rl.close();
      say("");
      resolve(line.trim());
    });
    rl.once("close", () => answered || reject(new Error("Cancelled.")));
  });
}

async function setup(config: Config, name: string) {
  if (!/^[\w -]{1,40}$/.test(name)) throw new Error("Use only letters, numbers, spaces, - and _ in the name.");
  const key = await askHidden(`Paste the API key for "${name}" from Actual (Settings > Security). It will not be shown: `);
  if (!/^actual_[\w-]{43}$/.test(key)) throw new Error("That is not an Actual API key. Nothing was saved.");
  const found = (await remoteBudgets(config, key)).filter((b) => b.groupId);
  if (found.length !== 1)
    throw new Error(`This key opens ${found.length} budgets, but it must open exactly one. Nothing was saved.`);
  saveBudget(config.serverUrl, { name, syncId: found[0].groupId!, key });
  say(`"${name}" now points to the budget called "${found[0].name}" in Actual. If that is the wrong one, run this again.`);
  say(`Next: npm run unlock "${name}"`);
}

async function unlock(config: Config, name: string) {
  const budget = findBudget(config.serverUrl, name);
  let password: string | undefined;
  let started = Date.now();
  const verify = () => openOnce(config, budget, password, (r) => r.getAccounts());
  try {
    await verify();
  } catch (error) {
    if ((error as { code?: string }).code !== "missing-key") throw error;
    password = await askHidden(`File password for "${name}" (will not be shown): `);
    started = Date.now();
    await verify();
  }
  saveUnlock(config.serverUrl, budget.syncId, password);
  say(`"${name}" is unlocked until you lock it or restart. Opening it took ${((Date.now() - started) / 1000).toFixed(1)} s.`);
}

function lockCommand(config: Config, name: string) {
  lock(config.serverUrl, findBudget(config.serverUrl, name).syncId);
  say(`"${name}" is locked.`);
}

const commands: Record<string, (config: Config, name: string) => unknown> = { setup, unlock, lock: lockCommand };
const [command, ...words] = process.argv.slice(2);
const name = words.join(" ").trim();
process.once("SIGINT", async () => {
  await close();
  process.exit(130);
});
try {
  if (!Object.hasOwn(commands, command ?? "") || !name)
    throw new Error("Usage: npm run setup <budget> | npm run unlock <budget> | npm run lock <budget>");
  const config = loadConfig();
  removeLeftovers(config);
  expireUnlocks(config.serverUrl);
  await commands[command](config, name);
  process.exit(0);
} catch (error) {
  process.stderr.write(`${(error as Error).message}\n`);
  process.exit(1);
}
