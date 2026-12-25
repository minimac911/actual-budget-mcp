// Asks for your server details, tests them, saves settings.json and prints the Claude Desktop entry.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import * as budget from "./budget.js";
import { say, ask } from "./cli.js";

try {
  budget.removeLeftovers();
  say(
    "Actual Budget setup. Your answers stay in settings.json on this computer.\n",
  );
  const owner = (await ask("Your first name: ")).trim();
  if (!owner)
    throw new Error('A name is needed, so that "my budget" means yours.');
  const serverURL = (
    await ask("Server address (e.g. https://budget.example.com): ")
  )
    .trim()
    .replace(/\/+$/, "");
  if (!/^https?:\/\//.test(serverURL))
    throw new Error("The address must start with http:// or https://");
  const password = await ask("Server password (hidden as you type): ", true);
  say("\nConnecting...");
  await budget.connect({ serverURL, password });
  const seen = new Set();
  const list = (await budget.listBudgets()).filter(
    (b) => b.groupId && !seen.has(b.groupId) && seen.add(b.groupId),
  );
  if (!list.length)
    throw new Error("Connected, but no budgets were found on that server.");
  list.forEach((b, i) =>
    say(`  ${i + 1}. ${b.name}${b.encryptKeyId ? " (has a password)" : ""}`),
  );
  const settings = {
    owner,
    serverURL,
    password,
    lockAfterHours: 12,
    budgets: {},
  };
  async function choose(key, question, optional, label) {
    const answer = (await ask(question)).trim();
    if (optional && !answer) return;
    const pick = list[Number(answer) - 1];
    if (!pick) throw new Error("That number is not in the list.");
    if (Object.values(settings.budgets).some((b) => b.syncId === pick.groupId))
      throw new Error("Each configured budget must be different.");
    settings.budgets[key] = {
      name: pick.name,
      syncId: pick.groupId,
      locked: Boolean(pick.encryptKeyId),
      ...(label && { label }),
    };
    const secret = pick.encryptKeyId
      ? await ask(
          `Encryption password for "${pick.name}" (hidden, tested but not saved): `,
          true,
        )
      : undefined;
    await budget.openBudget(settings, key, secret);
    const count = await budget.openAccountCount();
    say(
      `  Opened "${pick.name}": ${count} open accounts. ${pick.encryptKeyId ? "Password lock ON." : "No password, so no lock."}\n`,
    );
  }
  await choose("mine", `\nNumber of ${owner}'s own budget: `);
  await choose(
    "shared",
    "Number of the shared budget (press Enter to skip): ",
    true,
  );
  for (;;) {
    const key = (
      await ask(
        "\nShort name for another budget, e.g. caitlyn (press Enter to finish): ",
      )
    )
      .trim()
      .toLowerCase();
    if (!key) break;
    if (!/^[a-z][a-z0-9]*$/.test(key))
      throw new Error("Short names must be one lowercase word, e.g. caitlyn.");
    if (settings.budgets[key])
      throw new Error(`"${key}" is already used.`);
    const label = (
      await ask(`What should Claude call it, e.g. "Caitlyn's budget": `)
    ).trim();
    if (!label) throw new Error("A name is needed for this budget.");
    await choose(key, `Number of "${label}": `, false, label);
  }
  fs.writeFileSync(budget.SETTINGS_FILE, JSON.stringify(settings, null, 2), {
    mode: 0o600,
  });
  say("It works, and your settings are saved.\n");
  const entry = {
    command: process.execPath,
    args: [
      path.join(path.dirname(fileURLToPath(import.meta.url)), "server.js"),
    ],
  };
  say(
    "Add this to the Claude Desktop config file (Settings > Developer > Edit Config).",
  );
  say(
    'If the file already has content, add only the "mcpServers" part and keep the rest:\n',
  );
  say(JSON.stringify({ mcpServers: { "actual-budget": entry } }, null, 2));
  say("\nThen quit Claude Desktop fully and open it again.");
  await budget.close();
  process.exit(0);
} catch (e) {
  await budget.close();
  say(`\nSetup did not finish: ${e?.message ?? e}`);
  process.exit(1);
}
