# Tasks

## 1. Setup

- [x] 1.1 Note the host's Actual version; verify a matching `@actual-app/api` version is pinned and API keys are supported (26.12.0 or later)
- [x] 1.2 Create `package.json` and `tsconfig.json` with pinned dependencies; verify `npm install` and `npx tsc --noEmit` succeed
- [x] 1.3 Run a local test Actual server with a throwaway encrypted and unencrypted budget containing note templates and one automation; verify the automated tests open both
- [x] 1.4 Read a budget from the test server with an API key; verify budgets not on the key are refused and another signed-in session stays valid
- [x] 1.5 Time one open, read and close cycle against the real host using a throwaway budget; verify the time is recorded in design.md and accepted by the user
- [x] 1.6 Connect a stub MCP server returning made-up data to Claude Desktop; verify whether its logs contain tool results and record the finding in design.md

## 2. Budget access

- [x] 2.1 Load and validate `settings.json` and add `settings.example.json`; verify tests cover unknown budget names and rejection of non-local `http`
- [x] 2.2 Store secrets and unlock state in Credential Manager, with boot-time expiry; verify tests cover locked, unlocked, locked again, and restarted with the stored file password deleted
- [x] 2.3 Implement opening, reuse, queueing and cleanup; verify tests show no data directory remains after 2 idle minutes, a lock, a failed open, a normal close mid-request, or a start following a forced stop
- [x] 2.4 Implement the `setup`, `unlock` and `lock` commands with hidden input and one key per budget; verify a wrong file password leaves the test budget locked and anything other than an API key is rejected by `setup`

## 3. Tools

- [x] 3.1 Implement the stdio server with `list_budgets` and `lock_budget`; verify both over an MCP client and that stdout carries only protocol messages
- [x] 3.2 Implement `get_overview`; verify it returns note templates and the automation from the test budget
- [x] 3.3 Implement `get_budget_month`; verify template amounts appear, a broken template reports its reason, and nothing is budgeted
- [x] 3.4 Implement `query` with the row limit; verify tests cover grouping by category, truncation and an invalid field, and that the description covers fields, units, transfers and starting balances
- [x] 3.5 Add tests that only read methods are used and that no password or key appears in errors or logs; verify they pass

## 4. Documentation and integration

- [x] 4.1 Write the README: install, setup, unlock, lock, Claude Desktop configuration, privacy notes (training setting, other people's agreement, moving private transactions out first); verify by following it from a clean clone
- [x] 4.2 Export the test budgets, use every tool from Claude Desktop, export again; verify the data is unchanged and no local copy remains
