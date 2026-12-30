# budget-changes Specification

## Purpose

Lets Claude categorise transactions and link transfers in a budget, each one previewed and approved by the user before it is written, and able to be undone.

## Requirements

### Requirement: Nothing is deleted and no amount changes
The server SHALL offer no way to add or delete anything, or to change a transaction amount, a transaction date, a budget amount or a template. This applies to undo as well.

#### Scenario: After any change or undo
- **WHEN** a preview or an undo has been applied
- **THEN** the budget has the same transactions, with the same amounts, dates and accounts, and the same budget amounts and category notes as before

#### Scenario: Asked to do something else
- **WHEN** the user asks Claude to delete a transaction, or to change an amount or a template
- **THEN** no tool can do it, and Claude is told to say it must be done in Actual

### Requirement: Changes need an unlocked budget
A budget SHALL accept changes whenever it is unlocked, with no further permission. No tool can unlock a budget.

#### Scenario: Unlocked budget
- **WHEN** an approved preview is applied to an unlocked budget
- **THEN** the changes are written

#### Scenario: Locked budget
- **WHEN** the user locks the budget or restarts the computer
- **THEN** later changes are refused, including ones already previewed

### Requirement: Every change is previewed
The server SHALL write a change only from a preview it produced earlier. Producing a preview MUST NOT change the budget.

#### Scenario: Preview contents
- **WHEN** Claude proposes changes
- **THEN** the preview lists each item with enough detail to recognise it, its current value and its new value

#### Scenario: Matching the list to the approval
- **WHEN** a preview is produced
- **THEN** its items are numbered, and its summary states how many items of each kind there are and their total amount

#### Scenario: Too many items
- **WHEN** more than 25 items are proposed at once
- **THEN** no preview is created and Claude is told to split them into smaller previews

#### Scenario: Invalid item
- **WHEN** any proposed item is not allowed or does not exist
- **THEN** no preview is created, and each problem item is named with its reason

#### Scenario: Leaving items out
- **WHEN** the user approves only some items
- **THEN** a new preview with just those items is needed before anything is written

### Requirement: The user approves an exact preview
Applying SHALL require both the preview's identifier and the summary the server wrote for it, so the approval request the user sees describes what will happen.

#### Scenario: Summary does not match
- **WHEN** the summary given differs from the one the server wrote
- **THEN** nothing is written

#### Scenario: Preview used twice or expired
- **WHEN** a preview was already applied, or is more than 10 minutes old
- **THEN** nothing is written and a new preview is needed

### Requirement: Out-of-date previews are refused
The server SHALL compare every item with the latest synced budget before writing, and write nothing if any item has changed since the preview.

#### Scenario: Changed on another device
- **WHEN** a previewed transaction was categorised on a phone in the meantime
- **THEN** nothing is written and the changed item is named

### Requirement: Results are reported truthfully
The server SHALL report success only after the changes have reached the Actual server and match the preview when read back.

#### Scenario: Connection lost while applying
- **WHEN** the changes cannot be sent to the Actual server
- **THEN** the budget is reopened from the server, and the result states which items were saved and which were not

### Requirement: Categorising transactions
The server SHALL set a category only on transactions that have none and need one. It MUST NOT alter any other part of a transaction or create rules.

#### Scenario: Uncategorised purchase
- **WHEN** a category is approved for an uncategorised transaction
- **THEN** only its category changes

#### Scenario: Transactions that are refused
- **WHEN** an item already has a category, is a transfer between budget accounts, is the parent of a split, or is in an off-budget account
- **THEN** it is refused with the reason

#### Scenario: Changing it would change something else
- **WHEN** a transaction has a transfer payee but no linked side, or is linked to a side with a different note or schedule
- **THEN** it is refused with the reason

### Requirement: Linking transfers
The server SHALL link two existing transactions as a transfer only when they are in different open accounts, have exactly opposite amounts, are at most 7 days apart, neither is already linked or part of a split, neither already has a transfer payee, and both have the same schedule or none. It MUST NOT create or delete a transaction.

#### Scenario: Linking a pair
- **WHEN** a pair is approved
- **THEN** each side points to the other, and the number of transactions, their amounts and their dates are unchanged

#### Scenario: Pair between budget accounts
- **WHEN** either side of a pair between two budget accounts has a category
- **THEN** the preview shows that it will be cleared

#### Scenario: Pair with an off-budget account
- **WHEN** one account is off-budget
- **THEN** the category on the budget account's side is kept

#### Scenario: Different notes
- **WHEN** the two sides have different notes
- **THEN** the preview shows the combined note that both will have, so neither text is lost

#### Scenario: Different schedules
- **WHEN** the two sides are linked to different schedules, or only one is linked to a schedule
- **THEN** the pair is refused with the reason

#### Scenario: Several possible matches
- **WHEN** a transaction in a proposed pair could equally be paired with another one
- **THEN** the preview says so

### Requirement: Applied changes can be undone
Applying a preview SHALL return an undo that restores the previous values, using the same approval and out-of-date checks. The undo lasts until the server closes.

#### Scenario: Undo a categorisation
- **WHEN** the user approves the undo
- **THEN** the transactions have no category again

#### Scenario: Undo a linked transfer
- **WHEN** the user approves the undo
- **THEN** both transactions still exist, unlinked, with their previous payees, categories and notes

#### Scenario: Edited since
- **WHEN** one of the items was changed after being applied
- **THEN** the undo is refused and the item is named
