# actual-budget-mcp

A small MCP server that lets Claude Desktop answer questions about, and tidy up, [Actual Budget](https://actualbudget.org) files. It runs on your own Windows PC.

## What it needs

- Windows, Node 22.19 or later, and Claude Desktop
- An Actual server on 26.12.0 or later, reached over `https`. Keep `@actual-app/api` on the same version as the server.

## Set up

1. Run `npm install`.
2. In Actual, open the budget, go to Settings > Security and create an API key. A key opens only that budget. Repeat for each budget Claude may read.
3. Copy `settings.example.json` to `settings.json` and fill in your server address. Git ignores this file.
4. For each budget, run `npm run setup <name>`, for example `npm run setup mine`, and paste its key. Check that the budget name it shows is the right one. If several people share this PC, use their names rather than "mine", because Claude cannot tell who is typing.
5. In Claude Desktop, open Settings > Developer > Edit Config, add this with your own path, and restart Claude Desktop:

   ```json
   {
     "mcpServers": {
       "actual-budget": {
         "command": "node",
         "args": ["C:\\mcp-servers\\actual-budget-mcp\\src\\server.ts"]
       }
     }
   }
   ```

## Use

Run these in a terminal in this folder, not in the chat:

| Command | What it does |
|---|---|
| `npm run setup mine` | Adds a budget, or replaces its key. |
| `npm run unlock mine` | Lets Claude read and change that budget. Asks for the file password if it has one. |
| `npm run lock mine` | Stops Claude reading or changing it. You can also tell Claude to lock it. |

A budget locks itself when you restart the computer. With Windows Fast Startup on, "Shut down" may not count as a restart, so lock it yourself.

## Changes

**Any unlocked budget can be changed.** Claude can only:

- set the category of transactions that have none
- link two existing transactions as a transfer

It cannot add or delete transactions, or change amounts, dates, budget amounts or templates.

Before first use, export a backup in Actual: **Settings > Export data**. Changes reach all your devices within seconds, and no backup is made automatically.

1. Ask Claude, for example "categorise last week's transactions". It shows a numbered list, at most 25 items, with old and new values. Nothing is written yet. To see exactly what the server prepared, open the `preview_changes` result in the chat.
2. To leave items out, say so. Claude makes a new list.
3. Approve. Claude Desktop asks before it runs `apply_changes`, and shows a summary such as "Categorise 12 transactions (3,450.00) in mine". **Choose "allow once", never "always allow"**, or Claude can write without asking you.
4. To reverse it, ask Claude to undo. You approve the undo the same way.

A list can be applied for 10 minutes, and only if its transactions have not changed since. Undo lasts until Claude Desktop closes; after that, the previous values are still in the chat and you can put them back in Actual.

## Privacy

- **What Claude reads goes to Anthropic**, including payees, amounts and notes, and stays in your chat history. Check the model training setting in your Claude account. Claude Desktop also keeps a copy of chats on your PC. When checked in December 2026, its log files did not contain budget data.
- Locking stops further reading. It does not remove what is already in a chat.
- Add someone else's budget only if they agree, and only after moving out anything they must keep private, such as work transactions.
- API keys and file passwords are kept in Windows Credential Manager. Other programs running under your Windows account could read them.
- While you ask questions, an unencrypted copy of the budget is on your PC. It is deleted 2 minutes after the last question, or as soon as you lock the budget or close Claude Desktop. After a crash or forced stop, it is deleted at the next start. Putting the PC to sleep can delay this, so lock first.
- A key can write to its budget. This server writes only as described under Changes. If in doubt, revoke the key in Actual.
- Avoid using this in a chat that also has tools that send messages or post online. Payee names and notes are written by other people and could contain misleading instructions.

## Remove

To remove one budget, revoke its key in Actual and delete its `budget <name>` entry in Windows Credential Manager. To remove everything:

Delete the entry from Claude Desktop, revoke the keys in Actual, delete the `actual-budget-mcp` entries in Windows Credential Manager, then delete this folder.

## Development

`npm run check` checks types and `npm test` runs the tests. Tests that need an Actual server are skipped unless you start an empty throwaway one (package `@actual-app/sync-server`) and prepare it:

```
node test/seed.ts http://127.0.0.1:5006 C:\temp\fixture.json
$env:ACTUAL_TEST_FIXTURE = "C:\temp\fixture.json"; npm test
```
