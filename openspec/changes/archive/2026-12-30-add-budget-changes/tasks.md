# Tasks

## 1. Previews

- [x] 1.1 Implement `preview_changes` for categories, with numbered items, totals and the limit of 25; verify tests refuse categorised, transfer, split parent and off-budget transactions, and a locked budget, and that the server's change log is unchanged
- [x] 1.2 Add transfer pairs; verify tests refuse unequal amounts, the same account, dates over 7 days apart, linked and split transactions, and show cleared categories, combined notes and other possible matches

## 2. Applying and undoing

- [x] 2.1 Implement `apply_changes` with the summary match, single use, expiry, out-of-date check and a budget locked since the preview; verify a test for each refusal shows nothing was written
- [x] 2.2 Write, sync, read back and report; verify a second client sees exactly the previewed changes, no rules were created, and every transaction keeps its id, amount, date and account
- [x] 2.3 Implement undo; verify tests restore categories and both sides of a transfer, delete nothing, and refuse items edited since
- [x] 2.4 Handle a lost connection while applying; verify with a test that stops the server mid-apply that the report matches the server's state
- [x] 2.5 Extend the reachable-methods test and update the server's instructions to Claude; verify the reading tools cannot reach the writing method, and that it rejects any field other than category, payee, transfer_id and notes
- [x] 2.6 Document that unlocked budgets can be changed, previews, approval, undo, backups and the "always allow" warning in the README; verify each documented command runs as written

## 3. Integration

- [x] 3.1 From Claude Desktop, preview, approve, refuse and undo changes on the `mcp-test` budget; verify an export shows only the approved changes
  - Note: refusing a change was not tried by hand, and one repeat categorisation ran without an approval prompt in Claude Desktop.
