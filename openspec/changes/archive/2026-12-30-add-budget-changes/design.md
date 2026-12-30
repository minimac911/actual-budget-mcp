# Design

## Context

See proposal.md for motivation. The server reads through one module, `src/actual.ts`, which exposes a fixed list of library methods and keeps one budget open for 2 minutes. Checked in `@actual-app/api` 26.12.0:

- `updateTransaction` with a category does not learn categories, so it creates no rules.
- Transfers, tried on a local 26.12.0 server: setting `payee` to the other account's transfer payee together with `transfer_id`, on both sides, links them with no extra transaction. Setting only `payee` creates a third transaction. Clearing `payee` while `transfer_id` is set deletes the other side, so both must be cleared in one update.
- Updating one side of a linked transfer copies its note to the other side.
- Updating a linked transfer also copies its schedule to the other side.
- Updating a transaction that has a transfer payee but no `transfer_id` creates the other side.
- Writes go to the local copy and a background sync sends them about a second later. `sync()` sends them at once and throws on failure.

## Goals / Non-Goals

**Goals:** nothing is written that the user did not see; mistakes are easy to reverse; the read path stays as it is.

**Non-Goals:** a general editing API; previews or undo that survive a restart of the server.

## Decisions

**Two tools: `preview_changes` and `apply_changes`.** One preview can hold categories and transfers, so a tidy-up needs one approval. Alternative: a preview and apply pair per kind, which is four tools and more prompts.

**Unlocking is the only permission.** Any unlocked budget accepts changes, so there is no separate command or flag. Payee names and notes are written by other people and could try to steer Claude; the approval prompt is the main guard against that.

**Approval uses Claude Desktop's own prompt.** `apply_changes` is marked as destructive, so the client asks before running it. That prompt shows the tool's arguments, so the server's summary (for example "Categorise 12 transactions (3,450.00) and link 2 transfers (1,700.00) in mcp-test") is a required argument that must match exactly. Alternatives: approving in a terminal, which is safer but clumsy for routine use; MCP elicitation, which depends on client support.

**Previews are kept in memory** with the old and new value of each item, a random identifier, and a 10 minute limit. Applying syncs, compares old values, writes, calls `sync()`, reads back, and stores the reverse as a new preview: the undo. Undo previews have no time limit. At most 25 items each, so the list can be read before approving.

**Linking a transfer writes `payee`, `transfer_id`, `category` and `notes` in one update per side.** The number of transactions is counted before and after; any difference is treated as a failure. Undo clears the link and restores payee, category and notes in one update per side. Claude finds candidate pairs with `query`; the server only checks them. Alternative: letting Actual create the other side, which would duplicate transactions that are already imported.

**Failures.** All items are checked before the first write. If a write or sync fails, the local copy is discarded, the budget is reopened from the server, and each item is reported as saved or not saved.

**The library's `updateTransaction` is the only writing method in reach, wrapped so it accepts only `category`, `payee`, `transfer_id` and `notes`.** `payee` and `notes` are written only when linking or undoing a transfer. The wrapper is passed only to the apply step, and the existing test that lists reachable library methods is extended with it. After writing, transactions are compared with those from before: same ids, amounts, dates and accounts, or the result is reported as a failure.

## Risks / Trade-offs

- [The user chooses "always allow" for `apply_changes`] → Claude could apply without a prompt. The README warns against it; the kinds of change are limited; undo exists.
- [Claude describes a preview wrongly] → the approval prompt shows the server's own summary with counts and totals, but not every item. Items are numbered and limited to 25, and the README explains how to open the full preview in Claude Desktop.
- [Two unrelated transactions look like a transfer] → strict matching, both sides shown, other possible matches flagged, undo.
- [Actual deletes one side of a transfer when the other is unlinked wrongly] → single combined update, a count check, and tests for link and undo.
- [Changes reach every device within seconds] → preview, undo, and advice to export a backup before first use.
- [Undo is lost when Claude Desktop closes] → the previous values remain in the chat.
- [The background sync may send part of a batch before a failure] → the result is taken from the server's state, never assumed.

## Migration Plan

Budgets already unlocked can be changed after the upgrade. Rolling back the code leaves budgets untouched.
