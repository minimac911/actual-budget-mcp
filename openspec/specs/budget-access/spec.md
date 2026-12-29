# budget-access Specification

## Purpose

Controls which Actual budgets the server can open, how the user unlocks and locks them, and how secrets and local budget data are protected.

## Requirements

### Requirement: Only allowed budgets are reachable
The server SHALL open only budgets the user has set up, and every data request MUST name one of them.

#### Scenario: Budget not on the list
- **WHEN** a request names a budget that is not set up, including one that exists on the Actual server
- **THEN** the request fails and nothing is downloaded

#### Scenario: Listing budgets
- **WHEN** Claude lists budgets
- **THEN** it receives each set-up budget's name and whether it is locked, and no other files from the server

### Requirement: Each budget is set up once with its own key
The user SHALL set up each budget once, in a command run outside the chat, with an Actual API key that opens only that budget. The server password MUST NOT be requested or stored.

#### Scenario: Setting up a budget
- **WHEN** the user enters a key for a budget
- **THEN** the budget is found from the key alone, and its name in Actual is shown so the user can check it

#### Scenario: Key that opens several budgets
- **WHEN** the entered key opens more than one budget, or none
- **THEN** it is rejected without being stored

#### Scenario: Something other than an API key is entered
- **WHEN** the user enters a value that is not an Actual API key
- **THEN** it is rejected without being stored or repeated back

#### Scenario: Settings point to a different server
- **WHEN** the configured server address changes after setup
- **THEN** no saved key is sent to the new address, and the user is told to run setup

#### Scenario: Other devices stay signed in
- **WHEN** Claude reads a budget
- **THEN** the user's browser and phone stay signed in to Actual

#### Scenario: Connection no longer valid
- **WHEN** the key has been revoked
- **THEN** the request fails with a message telling the user to run setup again

### Requirement: Budgets are locked until the user unlocks them
Every budget SHALL start locked. Unlocking MUST happen in a command run by the user outside the chat, and no tool can unlock a budget.

#### Scenario: Locked budget requested
- **WHEN** Claude requests data from a locked budget
- **THEN** the request fails with a message telling the user which command to run

#### Scenario: Wrong file password
- **WHEN** the user unlocks an encrypted budget with a wrong password
- **THEN** unlocking fails and the budget stays locked

#### Scenario: Budget without a password
- **WHEN** the user unlocks an unencrypted budget
- **THEN** it unlocks without asking for a file password

### Requirement: Unlocking ends at lock or restart
A budget SHALL stay unlocked until the user locks it or restarts the computer. Locking a budget MUST NOT sign the user out of the Actual server.

#### Scenario: Lock from the chat
- **WHEN** the user asks Claude to lock or log out of a budget
- **THEN** its stored file password is deleted and later requests for it fail as locked

#### Scenario: Lock by command while the server runs
- **WHEN** the user runs the lock command while Claude Desktop is open
- **THEN** the next request for that budget fails as locked

#### Scenario: After a restart
- **WHEN** the server starts or receives a request, and the computer has restarted since a budget was unlocked
- **THEN** the budget is locked and its stored file password is deleted

### Requirement: Secrets stay out of files and chat
File passwords and API keys SHALL be stored only in Windows Credential Manager. No password or key can appear in tool arguments, tool results, logs, error messages or the configuration file.

#### Scenario: Connection fails
- **WHEN** a connection to the Actual server fails
- **THEN** the error reported contains no secret

### Requirement: Local budget copies are removed
The server SHALL delete the local copy of a budget 2 minutes after its last request, when the budget is locked, when another budget is opened, and when the server closes normally. Copies left by a forced stop or crash MUST be deleted at the next start.

#### Scenario: Budget left idle
- **WHEN** 2 minutes pass without a request for the open budget
- **THEN** no copy of it remains on disk

#### Scenario: Locked while open
- **WHEN** an open budget is locked, from the chat or by command
- **THEN** its copy is deleted within a few seconds

#### Scenario: Terminal command finishes
- **WHEN** a setup or unlock command succeeds or fails
- **THEN** no copy of the budget remains on disk

#### Scenario: Normal close during a request
- **WHEN** Claude Desktop closes the server normally while a request is running
- **THEN** the local copy is deleted before the server exits

#### Scenario: Leftovers after a forced stop
- **WHEN** the server starts and finds data from a process that is no longer running
- **THEN** that data is deleted before any request is served

### Requirement: Connections are encrypted in transit
The server SHALL connect only to an `https` Actual server address, except an address on the same computer.

#### Scenario: Plain HTTP address
- **WHEN** the configured address is `http` and not on the same computer
- **THEN** the server refuses to send any secret and reports the configuration error
