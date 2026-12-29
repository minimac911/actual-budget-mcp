# budget-insights Specification

## Purpose

Gives Claude read-only access to the data in an unlocked budget, so it can report on spending, analyse habits and judge whether plans are realistic.

## Requirements

### Requirement: Budget data is never changed
The server SHALL NOT offer any operation that creates, edits or deletes budget data.

#### Scenario: Budget after reading
- **WHEN** every read tool has been used on a budget
- **THEN** its data on the Actual server is unchanged

### Requirement: Budget overview
The server SHALL return accounts with balances, and category groups and categories with their notes and template definitions, whether written in notes or set up as automations.

#### Scenario: Category with a note template
- **WHEN** a category note holds a `#template` line
- **THEN** the overview includes that line

#### Scenario: Category with an automation
- **WHEN** a category's template was set up as a budget automation
- **THEN** the overview includes its definition

### Requirement: Monthly budget
The server SHALL return a month's budgeted, spent and balance figures per category, the income totals, and the amount each category's template would budget.

#### Scenario: Template amounts
- **WHEN** a month is requested
- **THEN** each templated category shows its template amount and nothing is budgeted

#### Scenario: Broken template
- **WHEN** one category's template cannot be calculated
- **THEN** that category shows the reason and the rest of the month is still returned

### Requirement: Read queries
The server SHALL run filtered, grouped and sorted read queries over a budget's data, including transactions.

#### Scenario: Spending by category
- **WHEN** Claude asks for transaction totals grouped by category for a date range
- **THEN** it receives one total per category

#### Scenario: Large result
- **WHEN** a query matches more rows than the row limit
- **THEN** the result is cut to the limit and says so

#### Scenario: Invalid query
- **WHEN** a query names a field that does not exist
- **THEN** an error describing the problem is returned

### Requirement: Data comes with the meaning Claude needs
The server SHALL tell Claude which tables and fields can be queried, that amounts are in hundredths of the currency unit, and how to exclude transfers and starting balances from spending and income.

#### Scenario: Reading an amount
- **WHEN** a transaction of 12.50 is returned as 1250
- **THEN** the tool's description states the unit, so it is reported as 12.50

#### Scenario: Money moved between own accounts
- **WHEN** Claude looks up how to total spending
- **THEN** the tool's description explains how to leave out transfers and starting balances

### Requirement: Results reflect the Actual server
Each request SHALL use the budget as currently synced to the Actual server.

#### Scenario: Change made elsewhere
- **WHEN** a transaction is added on another device and synced
- **THEN** the next request includes it
