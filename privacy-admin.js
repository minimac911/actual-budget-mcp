// Local-only admin tool for account-scoped payee masking. Never exposed as an MCP tool: run this
// yourself, in a separate terminal, while Claude Desktop is or isn't running - it talks to Actual
// directly and shows real names, which is fine here because only you see this terminal.
import * as budget from "./budget.js";
import * as config from "./privacy/config.js";
import * as people from "./privacy/people.js";
import { say, ask } from "./cli.js";

const [, , cmd, ...args] = process.argv;

async function withOpenBudget(budgetKey, fn) {
  const s = budget.readSettings();
  if (!s.budgets[budgetKey])
    throw new Error(`No budget called "${budgetKey}" in settings.json.`);
  const secret = s.budgets[budgetKey].locked
    ? await ask(`Encryption password for "${budget.label(s, budgetKey)}": `, true)
    : undefined;
  await budget.openBudget(s, budgetKey, secret);
  try {
    return await fn(s);
  } finally {
    await budget.close();
  }
}

async function listBudgets() {
  const s = budget.readSettings();
  for (const key of Object.keys(s.budgets)) say(`${key}\t${budget.label(s, key)}`);
}

async function listAccounts(budgetKey) {
  await withOpenBudget(budgetKey, async () => {
    const real = await budget.rawAccounts();
    const cfg = config.load();
    if (!cfg.ok)
      say(
        `(no valid privacy config yet - every account is masked to Claude right now, regardless of this list)\n`,
      );
    const maskedIds = new Set(
      cfg.ok ? (cfg.data.budgets[budgetKey]?.maskedAccountIds ?? []) : [],
    );
    for (const a of real)
      say(
        `${a.id}  ${maskedIds.has(a.id) ? "[MASKED]  " : "[unmasked]"}  ${a.name}${a.closed ? " (closed)" : ""}`,
      );
  });
}

async function listCategories(budgetKey) {
  await withOpenBudget(budgetKey, async () => {
    for (const c of await budget.rawCategories())
      say(`${c.id}  "${c.name}"  (group ${c.groupId} "${c.groupName}")`);
  });
}

async function setMasked(budgetKey, accountId, masked) {
  await withOpenBudget(budgetKey, async () => {
    const real = await budget.rawAccounts();
    if (!real.some((a) => a.id === accountId))
      throw new Error(`No account with id "${accountId}" in that budget.`);
  });
  await config.setAccountMasked(budgetKey, accountId, masked);
  say(`${masked ? "Masking turned ON" : "Masking turned off"} for account ${accountId} in "${budgetKey}".`);
}

async function setAlias(budgetKey, field, id, alias) {
  await config.setAlias(budgetKey, field, id, alias || undefined);
  say(alias ? "Alias set." : "Alias removed.");
}

async function unreviewed() {
  const rows = people.listUnreviewed(people.load());
  if (!rows.length) return say("No unreviewed payees.");
  for (const r of rows) say(`${r.alias}  business=${r.isBusiness}  real="${r.name}"`);
}

async function business(name) {
  const entry = await people.markBusiness(name, true);
  say(`Marked as a business, real name will be shown: ${entry.alias} ("${name}")`);
}

async function review(name) {
  const entry = await people.markReviewed(name);
  say(`Marked reviewed, stays aliased: ${entry.alias} ("${name}")`);
}

async function link(variant, canonical) {
  const entry = await people.linkVariant(variant, canonical);
  say(`"${variant}" now resolves to ${entry.alias} ("${canonical}").`);
}

async function lookup(term) {
  const store = people.load();
  const byAlias = Object.entries(store.people).find(
    ([, p]) => p.alias.toLowerCase() === term.toLowerCase(),
  );
  if (byAlias) return say(`${term} -> real name "${byAlias[0]}"`);
  const entry = people.lookup(store, term);
  say(
    entry
      ? `"${term}" -> ${entry.alias}${entry.isBusiness ? " (business, real name is shown)" : ""}`
      : `No alias yet for "${term}".`,
  );
}

const HELP = `Usage: node privacy-admin.js <command> [args]

  budgets                                  List configured budget keys
  accounts <budgetKey>                     List accounts, id and mask state
  categories <budgetKey>                   List categories, id and group
  mask <budgetKey> <accountId>             Turn masking ON for an account
  unmask <budgetKey> <accountId>           Turn masking off for an account
  alias-account <budgetKey> <id> [alias]   Set/remove a display alias (omit alias to remove)
  alias-category <budgetKey> <id> [alias]  Same, for a category
  alias-group <budgetKey> <id> [alias]     Same, for a category group
  init                                     Create an empty privacy config (nothing masked)
  unreviewed                               List payees not yet reviewed
  business "<real name>"                   Mark a payee as a business (shown unmasked)
  review "<real name>"                     Mark a payee reviewed, stays aliased
  link "<variant>" "<canonical>"           Treat a spelling variant as the same person
  lookup "<real name or alias>"            Look up the other side
`;

try {
  switch (cmd) {
    case "budgets":
      await listBudgets();
      break;
    case "init":
      await config.init();
      say("Created an empty privacy config. Nothing is masked yet.");
      break;
    case "accounts":
      await listAccounts(args[0]);
      break;
    case "categories":
      await listCategories(args[0]);
      break;
    case "mask":
      await setMasked(args[0], args[1], true);
      break;
    case "unmask":
      await setMasked(args[0], args[1], false);
      break;
    case "alias-account":
      await setAlias(args[0], "accountAliases", args[1], args[2]);
      break;
    case "alias-category":
      await setAlias(args[0], "categoryAliases", args[1], args[2]);
      break;
    case "alias-group":
      await setAlias(args[0], "groupAliases", args[1], args[2]);
      break;
    case "unreviewed":
      await unreviewed();
      break;
    case "business":
      await business(args[0]);
      break;
    case "review":
      await review(args[0]);
      break;
    case "link":
      await link(args[0], args[1]);
      break;
    case "lookup":
      await lookup(args[0]);
      break;
    default:
      say(HELP);
  }
  process.exit(0);
} catch (e) {
  say(`Error: ${e?.message ?? e}`);
  process.exit(1);
}
