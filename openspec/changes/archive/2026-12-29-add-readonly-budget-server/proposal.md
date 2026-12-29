# Proposal

## Why

We want to ask Claude questions about money held in Actual Budget (where to save more, whether the plan is realistic, how much goes to investing) without handing financial data to a third-party MCP server. A small server of our own can be audited and limited to the features wanted.

## What Changes

- A local, read-only MCP server for Claude Desktop, connecting to a hosted Actual server.
- Only budgets the user has set up, each with its own Actual API key, can be opened.
- The user sets up each budget once. Every budget starts locked; the user unlocks it outside the chat and can lock it from the chat or a command.
- Claude can read transactions, accounts, categories with notes and templates, monthly budgets and template amounts, and run its own read queries for reporting and analysis.
- Secrets are kept in Windows Credential Manager. A local copy exists only while a budget is in use, and is deleted after 2 minutes without a request.

Not in this change:

- **Phase 2:** changes with a preview (categorising transactions, budget amounts, templates).
- **Phase 3:** creating and managing Actual rules, with a preview.
- Phone or web access, and anonymising data.

## Capabilities

### New Capabilities

- `budget-access`: which budgets the server can open, unlocking and locking them, and how secrets and local copies are protected.
- `budget-insights`: the read-only data Claude can retrieve from an unlocked budget.

### Modified Capabilities

None.

## Impact

- New TypeScript project in this repository.
- Dependencies: `@actual-app/api`, `@modelcontextprotocol/sdk`, `zod`, `@napi-rs/keyring`.
- Needs an Actual server on 26.12.0 or later, which added API keys.
- Claude Desktop configuration on the user's Windows PC.
- Budget data returned by the tools is sent to Claude. Someone else's budget should be set up only with their agreement, and after anything they must keep private has been moved out of it.
