# Design

## Context

Empty repository. See proposal.md for motivation. Facts checked in the `@actual-app/api` 26.12.0 package:

- It writes the budget database, which it needs decrypted, to its data directory. Its own settings store, including encryption keys, is initialised as memory-only.
- The library has only one budget open at a time, shared by the whole process, so requests must not overlap.
- `shutdown()` syncs and closes the budget. If `init` was given a password it also revokes the server session; if given a `sessionToken` it does not.
- It logs to the console unless `verbose: false`, which would corrupt stdio.
- It has `aqlQuery` (`runQuery` is deprecated) and `getCategoryTemplateAmount`, but no method to read budget automations.

## Goals / Non-Goals

**Goals:** a codebase small enough to read in one sitting; fail locked; no budget data at rest once a budget is idle or locked.

**Non-Goals:** protection from other programs running as the same Windows user; remote transport.

## Decisions

**Run TypeScript directly on Node 22.18+.** Node strips types itself, so there is no build step. `tsc --noEmit` and `node:test` cover checking. Install scripts are disabled in `.npmrc`; the native packages ship ready-made binaries.

**Keep one budget open for 2 minutes after the last request.** Downloading for every request took 1.3 s on the real host, which the user found slow. The open budget is synced before each request, so results stay current; if that fails it is reopened from scratch. A check every second closes it and deletes its directory when it is idle or has been locked, including from the terminal. Jobs are queued because the library has one open budget per process. On a normal close the server deletes the directory; after a forced stop, the next start does. Alternative: delete after every request, which leaves less on disk but is slow.

**Close without the library's `shutdown()`.** It syncs once more before closing. We send `close-budget` directly, as there is never anything to send.

**One Actual API key per budget.** Actual 26.12.0 creates keys per budget in its settings, so the server itself refuses every other budget, and each key can be revoked alone. `setup <name>` finds the budget from its key, so no Sync IDs are copied; a key that opens several budgets is refused. `init` accepts the key as `sessionToken`. A key can still write, so read-only depends on our code. Alternative: signing in with the server password, rejected because that session reaches every file.

**Secrets are stored per server address.** The Credential Manager entry name includes the server origin, so editing `settings.json` cannot send a key to another server.

**Unlock is a CLI in the same codebase.** `unlock <budget>` and `lock <budget>` share the server's modules. Passwords are typed with echo off. `unlock` verifies by downloading once. The server reads Credential Manager on every call, so no communication between processes is needed. Alternative: MCP elicitation, rejected because it depends on client support and passes through the client.

**Restart expiry by boot time.** The unlock entry stores the boot time (now minus uptime). A mismatch of more than a minute means locked, and the entry is deleted. This is checked at startup and on every request. Clock changes can lock early, which is the safe direction. With Windows Fast Startup, "Shut down" does not reset uptime; "Restart" does.

**`@napi-rs/keyring` for Credential Manager.** Node has no built-in access. It is one more third party that sees secrets, so pin the version. Alternative: calling PowerShell with DPAPI files, which is more code and does not meet the requirement.

**Five tools:** `list_budgets`, `lock_budget`, `get_overview`, `get_budget_month`, `query`. `query` takes a table, filter, select, group, order, limit and offset as JSON and applies them to the API's `q()` builder, so nothing is evaluated as code. Default row limit 500. Alternative: one tool per report, which is more code and less flexible.

**Query guidance lives in the tool description.** It lists the main tables and fields, the amount unit, and how to exclude transfers (`transfer_id`) and starting balances (`starting_balance_flag`). Descriptions reach Claude without an extra call.

**Automations read through `query`'s engine.** `categories.goal_def` and `template_settings` are in the query schema; the overview includes them beside the category notes, read from the `notes` table in one query.

**Configuration in `settings.json`** (already gitignored): the server URL only. Budget names, Sync IDs and keys are in Credential Manager.

**Silence the library.** `verbose: false`, and console output is suppressed around API calls so budget data cannot reach stdout or client logs. Errors are reduced to a message with known secrets removed.

**Read-only by construction.** Only read methods are imported in one access module; a test asserts the list.

## Risks / Trade-offs

- [Speed] → before this change, 2.0 s for the first request and 1.3 s after, on the real host with a small budget. With the budget kept open: 2.9 s for the first request, about 0.25 s after.
- [A decrypted copy stays on disk for up to 2 minutes after a request, longer if the PC sleeps] → accepted by the user for speed; disk encryption.
- [Opening and syncing could send changes back] → checked: the test server's change log is identical before and after using every tool.
- [API version differs from the host's Actual version] → the host runs 26.12.0 and the API is pinned to 26.12.0; upgrade both together.
- [A crash leaves a decrypted copy until next start] → startup purge; disk encryption.
- [A key is revoked] → a clear error asking the user to run `setup` for that budget.
- [Claude Desktop keeps chats, including budget answers, in local app storage] → outside our control; documented. Checked on 2026-12-29 with made-up data: its MCP log files recorded no tool arguments or results.
- [Payee names and notes are untrusted text that reaches the model] → no write tools exist in this change.

## Migration Plan

New software; nothing to migrate. Removal: delete the Claude Desktop entry, the Credential Manager entries and the folder.
