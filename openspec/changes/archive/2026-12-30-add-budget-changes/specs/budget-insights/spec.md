# Spec Delta

## RENAMED Requirements

- FROM: `### Requirement: Budget data is never changed`
- TO: `### Requirement: Reading never changes a budget`

## MODIFIED Requirements

### Requirement: Reading never changes a budget
The reading tools SHALL NOT create, edit or delete budget data.

#### Scenario: Budget after reading
- **WHEN** every read tool has been used on a budget
- **THEN** its data on the Actual server is unchanged
