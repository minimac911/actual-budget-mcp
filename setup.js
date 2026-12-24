// Asks for your server details, tests them, saves settings.json and prints the Claude Desktop entry.
import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import * as budget from './budget.js';

const say = (t = '') => process.stdout.write(t + '\n');
let hide = false;
const output = new Writable({ write(c, e, cb) { if (!hide) process.stdout.write(c, e); cb(); } });
const rl = readline.createInterface({ input: process.stdin, output, terminal: process.stdin.isTTY });
const lines = rl[Symbol.asyncIterator]();
async function ask(question, secret = false) {
  process.stdout.write(question);
  hide = secret;
  const { value } = await lines.next();
  hide = false;
  if (secret) say();
  return value ?? '';
}

try {
  budget.removeLeftovers();
  say('Actual Budget setup. Your answers stay in settings.json on this computer.\n');
  const owner = (await ask('Your first name: ')).trim();
  if (!owner) throw new Error('A name is needed, so that "my budget" means yours.');
  const serverURL = (await ask('Server address (e.g. https://budget.example.com): ')).trim().replace(/\/+$/, '');
  if (!/^https?:\/\//.test(serverURL)) throw new Error('The address must start with http:// or https://');
  const password = await ask('Server password (hidden as you type): ', true);
  say('\nConnecting...');
  await budget.connect({ serverURL, password });
  const seen = new Set();
  const list = (await budget.listBudgets()).filter(b => b.groupId && !seen.has(b.groupId) && seen.add(b.groupId));
  if (!list.length) throw new Error('Connected, but no budgets were found on that server.');
  list.forEach((b, i) => say(`  ${i + 1}. ${b.name}${b.encryptKeyId ? ' (has a password)' : ''}`));
  const settings = { owner, serverURL, password, lockAfterHours: 12, budgets: {} };
  async function choose(key, question, optional) {
    const answer = (await ask(question)).trim();
    if (optional && !answer) return;
    const pick = list[Number(answer) - 1];
    if (!pick) throw new Error('That number is not in the list.');
    if (settings.budgets.mine?.syncId === pick.groupId) throw new Error('Your own and the shared budget must be different.');
    settings.budgets[key] = { name: pick.name, syncId: pick.groupId, locked: Boolean(pick.encryptKeyId) };
    const secret = pick.encryptKeyId ? await ask(`Encryption password for "${pick.name}" (hidden, tested but not saved): `, true) : undefined;
    await budget.openBudget(settings, key, secret);
    const { accounts } = await budget.accounts();
    say(`  Opened "${pick.name}": ${accounts.length} open accounts. ${pick.encryptKeyId ? 'Password lock ON.' : 'No password, so no lock.'}\n`);
  }
  await choose('mine', `\nNumber of ${owner}'s own budget: `);
  await choose('shared', 'Number of the shared budget (press Enter to skip): ', true);
  fs.writeFileSync(budget.SETTINGS_FILE, JSON.stringify(settings, null, 2), { mode: 0o600 });
  say('It works, and your settings are saved.\n');
  const entry = { command: process.execPath, args: [path.join(path.dirname(fileURLToPath(import.meta.url)), 'server.js')] };
  say('Add this to the Claude Desktop config file (Settings > Developer > Edit Config).');
  say('If the file already has content, add only the "mcpServers" part and keep the rest:\n');
  say(JSON.stringify({ mcpServers: { 'actual-budget': entry } }, null, 2));
  say('\nThen quit Claude Desktop fully and open it again.');
  await budget.close();
  process.exit(0);
} catch (e) {
  await budget.close();
  say(`\nSetup did not finish: ${e?.message ?? e}`);
  process.exit(1);
}
