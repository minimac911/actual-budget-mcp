# Actual Budget MCP

A private, mostly read-only [MCP](https://modelcontextprotocol.io) server that lets Claude Desktop answer questions about your self-hosted [Actual Budget](https://actualbudget.org).

- **Mostly read-only.** The only change it can make is setting a transaction's category; it has no tools to add or delete anything.
- **More than one budget.** Your own, optionally a shared one, and any others you add during setup.
- **Payee masking.** Pick specific accounts (by their real-world owner, e.g. someone else's), and every payee name and note in them is hidden from Claude by default, replaced with a stable alias like "Person 014".
- **Password lock.** An encrypted budget needs its password before Claude can read it, and you can log out at any time.
- **Runs on your computer.** Your Actual server does not need to be open to the internet.
- **Few direct dependencies.** Actual's official API, the official MCP SDK, and `zod` for checking input.

## Contents

- [Requirements](#requirements)
- [Install](#install)
- [Update](#update)
- [Usage](#usage)
- [The password lock](#the-password-lock)
- [Settings](#settings)
- [Payee masking](#payee-masking)
- [Security and privacy](#security-and-privacy)
- [Tools](#tools)
- [How it works](#how-it-works)
- [Troubleshooting](#troubleshooting)
- [Limitations](#limitations)
- [Tests](#tests)
- [Uninstall](#uninstall)

## Requirements

- Windows. The password window is Windows-only; budgets without a password should also work on macOS and Linux, but this is untested.
- [Node.js](https://nodejs.org) 22 or newer
- Claude Desktop
- An Actual Budget server that this computer can reach

## Install

1. Put this folder somewhere permanent and outside OneDrive, for example:

   ```
   C:\Users\<you>\mcp-servers\actual-budget-mcp
   ```

2. Open a terminal in the folder (type `cmd` in the File Explorer address bar) and run:

   ```
   npm ci
   node setup.js
   ```

   Setup asks for your first name, server address and server password. It then lists your budgets so you can pick your own, optionally a shared one, and then as many further budgets as you like, each under a short name and a label you choose. If a budget is encrypted, it also asks for that password to test it, but does not save it.

3. In Claude Desktop, open **Settings > Developer > Edit Config** and add the text that setup prints. It looks like this:

   ```json
   {
     "mcpServers": {
       "actual-budget": {
         "command": "C:\\Program Files\\nodejs\\node.exe",
         "args": ["C:\\Users\\<you>\\mcp-servers\\actual-budget-mcp\\server.js"]
       }
     }
   }
   ```

   If the file already has content, add only the `mcpServers` part and keep the rest.

4. Quit Claude Desktop fully (right-click its tray icon > **Quit**), then open it again.

5. Ask: _"What are my account balances in my budget?"_

## Update

1. Quit Claude Desktop fully.
2. Copy the new files over the old ones, in the same folder.
3. Run `npm ci`. If you are coming from version 1, also run `node setup.js`.
4. Open Claude Desktop. Its config does not need to change.

## Usage

Ask in plain language and name the budget:

| Say                                           | Budget used                               |
| --------------------------------------------- | ----------------------------------------- |
| "my budget" or "\<your name\>'s budget"       | Yours                                     |
| "shared budget" or "our budget"               | Shared                                    |
| Something unclear, or anyone's "contribution" | Claude is told to ask you                 |
| Another person's budget                       | Claude is told to say it is not connected |

Examples:

- "Which categories are overspent this month in the shared budget?"
- "Compare my grocery spending from April to September."
- "Show every transaction over 1,000 in our budget since July."
- "Are there any uncategorised transactions in my budget?"
- "Is my budget unlocked?"
- "Log out of my budget."

## The password lock

A budget is locked if it uses **end-to-end encryption** in Actual. A budget without it is always available.

**Unlocking.** The first question about a locked budget opens a password window on your computer. After three wrong attempts it stops. If you take longer than about 45 seconds, Claude asks you to repeat your question; the window stays open for up to 5 minutes.

**Locking.** The budget locks again when any of these happens:

- you ask Claude to log out
- Claude Desktop quits (closing its window usually leaves it running in the tray)
- 12 hours have passed since you unlocked it

Locking forgets the password and deletes the local copy of that budget.

**Adding or changing encryption.** Do this in Actual's settings, then run `node setup.js` again. Export a backup and sync your other devices first. Keep the password safe: without it, the encrypted copy on the server cannot be opened.

## Settings

Setup creates `settings.json`. Run `node setup.js` again to change it, or edit it by hand and restart Claude Desktop.

| Setting          | Meaning                                                      |
| ---------------- | ------------------------------------------------------------- |
| `owner`         | Your name, so that "my budget" means yours                  |
| `serverURL`     | Address of your Actual server                               |
| `password`      | Actual **server** password                                  |
| `lockAfterHours`| Hours until an unlocked budget locks; more than 0, up to 24 |
| `budgets.<key>` | Name, sync ID, whether it's locked, and its display label   |

`budgets.mine` and, if you added one, `budgets.shared` are always available. During setup you can add further budgets under short names of your choosing (e.g. `caitlyn`), each with a label Claude will use for it (e.g. "Caitlyn's budget").

## Payee masking

For any budget, you can pick specific accounts whose payees Claude never sees by their real name. This is for accounts where the money moves between *other* people - for example a household member's own account in a shared budget - where notes and payee names could otherwise expose things about them that aren't yours to share.

**How it works**

- Masking is chosen per account, by that account's ID, stored in a local config file. Renaming the account later doesn't turn masking off.
- In a masked account, every payee is replaced with a stable alias like "Person 014" by default, and notes and the original imported payee text are left out entirely.
- The alias is yours to keep: the same person always gets the same alias, everywhere, including in accounts and budgets you haven't masked - so their name doesn't leak there either once it's been hidden once.
- You can mark specific payees as businesses; their real name is always shown, in every account.
- Account, category and category group names can also be given an alias, for cases where the name itself identifies someone (e.g. a category called "Gifts for Caitlyn").
- Filters (`account`, `category`, `payee`, `text`) match only what Claude can see, so asking it to search for a hidden name or note confirms nothing. An alias like "Person 014" works as a filter value too.
- If the masking config is missing, unreadable, or refers to an account that no longer exists, every account is masked until this is fixed - never the other way around.

**The admin tool**

Run this yourself, in your own terminal; it is never exposed to Claude:

```
node privacy-admin.js
```

with no arguments for the full command list - listing accounts and categories, turning masking on or off per account, listing payees you haven't reviewed yet, marking a business, linking a spelling variant to an existing person, and looking up either side of an alias. Variants are never merged automatically - if "Caity" and "Caitlyn Mostert" are the same person, link them yourself.

The alias map and masking config live outside this folder (under `%APPDATA%\actual-budget-mcp-privacy\`, or a gitignored `privacy-data/` folder here if `APPDATA` isn't set), so they survive updates and are never committed. The running server rereads both on every request, so changes you make with the admin tool - turning masking on or off, adding an alias - take effect on your very next question, with no restart needed.

## Security and privacy

**What is protected**

- Encryption passwords go straight from the password window to this program. They are held in memory while unlocked, and never saved or sent to Claude.
- Only the budgets chosen in setup can be opened.
- Actual's own logging is switched off, so it does not end up in Claude Desktop's log files.
- Package versions are fixed in `package-lock.json`, and install scripts are disabled in `.npmrc`.
- Payees, notes and other text are masked before any tool builds its response, and errors are stripped of anything but your own generic, pre-written messages - so a bug can't make budget content show up where it shouldn't.

**What to be aware of**

- **What Claude looks up is sent to Anthropic** as part of your chat, and stays in that chat until you delete it.
- `settings.json` holds your server password **unencrypted**. Do not share, sync or commit it.
- While a budget is open, a readable copy sits in the `data` folder. After a crash or power cut, it can remain until the server next starts.
- Anyone using your Windows user, or an administrator of the computer, could read these files.
- While a budget is unlocked, any chat in your Claude account that can reach this computer can read it.
- Payee masking hides names from Claude, not from you - the admin tool, Actual itself, and anyone with access to this computer can still see everything.
- The alias map and masking config are as readable as `settings.json`: anyone using your Windows user, or an administrator, could open them.

The included `.gitignore` keeps `settings.json`, `data`, `node_modules` and the local `privacy-data/` fallback out of Git.

**More than one person.** Each person should use their own Windows user, Claude account and copy of this folder. "My budget" then means theirs, and both can still connect the shared budget.

## Tools

| Tool               | What it returns                                                                                   |
| ------------------ | ------------------------------------------------------------------------------------------------- |
| `list_accounts`    | Account balances and totals                                                                       |
| `get_budget_month` | Budgeted, spent and remaining per category for a month                                            |
| `get_transactions` | Transactions in a date range, filtered by account, category, payee, text, amount or uncategorised |
| `get_spending`     | Total spending by category, group, payee or month                                                 |
| `set_category`     | Sets the category of one transaction, found by id from `get_transactions`                         |
| `lock_status`      | Which budgets are locked, and time left                                                           |
| `log_out`          | Locks one or all password-protected budgets                                                       |

Notes on the figures:

- Amounts are in the budget's own currency. In transactions, negative means money out.
- `get_spending` subtracts refunds. It leaves out income, off-budget accounts, and transfers without a category.
- Split transactions are counted by their parts.
- Hidden categories are left out of the category list in `get_budget_month`, but are still part of its totals.
- In a masked account, payees are replaced with an alias and notes are left out - see [Payee masking](#payee-masking).

## How it works

```
Claude Desktop  <-- stdio -->  server.js  <-->  budget.js  <-- HTTP(S) -->  Actual server
                                                    |     \
                                             ask-password.js  privacy/ (masking)
                                                                   ^
                                                        privacy-admin.js (you, in a terminal)
```

| File                 | Purpose                                                        |
| -------------------- | ---------------------------------------------------------------- |
| `server.js`          | Defines the tools and tells Claude which budget is which      |
| `budget.js`          | Opens, syncs, locks and reads budgets through Actual's API    |
| `ask-password.js`    | Shows the Windows password window                              |
| `setup.js`           | Asks for your details, tests them and writes `settings.json` |
| `cli.js`             | Small terminal prompt helper shared by `setup.js` and `privacy-admin.js` |
| `privacy/`           | The masking layer: config, alias map, and applying both to tool output |
| `privacy-admin.js`   | Local-only command to manage masking; never exposed to Claude  |
| `data/`              | Temporary local copies, deleted on lock or exit                |

Actual's server stores budget files rather than answering questions about them. The API therefore downloads the budget and does the calculations locally, using Actual's own code. It refreshes from the server at most once a minute.

Actual opens one budget at a time, so requests run one after another. Switching between budgets can take a moment.

## Troubleshooting

| Problem                                                | What to do                                                                                                 |
| ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------- |
| The tools do not appear in Claude                      | Quit Claude Desktop from the tray and reopen it. Check that the path in its config is right and uses `\\`. |
| `network-failure`                                      | Check that the server address opens in a browser on this computer.                                         |
| `invalid-password`                                     | The Actual server password is wrong. Run `node setup.js` again.                                            |
| `settings.json is missing` or `from an older version`  | Run `node setup.js`.                                                                                       |
| No password window                                     | Look behind other windows and on other screens.                                                            |
| `out-of-sync-migrations`                               | Actual is newer than this API version. Run `npm install @actual-app/api@latest`.                           |
| A budget stopped opening after changing its encryption | Run `node setup.js` again.                                                                                 |
| Files cannot be replaced or deleted                    | Quit Claude Desktop from the tray first.                                                                   |
| A budget warns its privacy config has a problem        | Run `node privacy-admin.js accounts <key>` to check the config matches real account IDs. Until fixed, every account in that budget is masked. |

**Self-signed HTTPS certificate.** Before running setup, enter:

```
set NODE_EXTRA_CA_CERTS=C:\path\to\certificate.pem
```

Then add this next to `args` in the Claude Desktop config:

```json
"env": { "NODE_EXTRA_CA_CERTS": "C:\\path\\to\\certificate.pem" }
```

## Limitations

- It cannot import statements, add payees or categories, or set budget amounts. It can only set a transaction's category to one that already exists.
- It works only while Claude Desktop is running on this computer.
- Package updates are not automatic. Run `npm audit` now and then to check for known vulnerabilities.
- It was built with version 26.12.0 of Actual's API. A much older or newer server may need a different version.

## Tests

```
npm test
```

Runs entirely on invented fixtures - no real budget, settings, or privacy data is touched.

## Uninstall

1. Remove the `actual-budget` entry from the Claude Desktop config.
2. Quit Claude Desktop fully.
3. Delete this folder. Your budgets on the Actual server are not affected.
