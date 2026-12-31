# Proposal

## Why

Claude can point out uncategorised transactions and unlinked transfers, but the user has to fix each one by hand in Actual. We want Claude to make those changes, without a mistake silently spreading to every device.

## What Changes

- Claude can propose two kinds of change: set the category of uncategorised transactions, and link two existing transactions as a transfer.
- Nothing is ever deleted, and no amount is ever changed.
- Every change is previewed first as a numbered list of at most 25 items, with old and new values and a total. Nothing is written until the user approves that exact preview.
- Any unlocked budget accepts changes.
- Applying a preview returns an undo, which goes through the same approval.

Not in this change:

- Changing the category of transactions that already have one, except clearing it when linking a transfer.
- Adding or deleting transactions, or altering their amount or date.
- Setting budget amounts and editing templates. Claude can still read them and make suggestions.
- Creating the missing side of a transfer, or unlinking transfers other than by undo.
- Creating or managing Actual rules (phase 3).

## Capabilities

### New Capabilities

- `budget-changes`: which changes can be made to a budget, and how they are previewed, approved, applied and undone.

### Modified Capabilities

- `budget-insights`: the rule that budget data is never changed now covers the reading tools only.

## Impact

- `src/secrets.ts`, `src/cli.ts`, `src/actual.ts`, `src/tools.ts`, their tests and the README. No new dependencies.
- Changes sync to every device that uses the budget.
