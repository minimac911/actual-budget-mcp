# actual-budget-mcp

A small, read-only MCP server that lets Claude Desktop answer questions about your [Actual Budget](https://actualbudget.org) files. It runs on your own Windows PC.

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
| `npm run unlock mine` | Lets Claude read that budget. Asks for the file password if it has one. |
| `npm run lock mine` | Stops Claude reading it. You can also tell Claude to lock it. |

A budget locks itself when you restart the computer. With Windows Fast Startup on, "Shut down" may not count as a restart, so lock it yourself.

## Privacy

- **What Claude reads goes to Anthropic**, including payees, amounts and notes, and stays in your chat history. Check the model training setting in your Claude account. Claude Desktop also keeps a copy of chats on your PC. When checked in December 2026, its log files did not contain budget data.
- Locking stops further reading. It does not remove what is already in a chat.
- Add someone else's budget only if they agree, and only after moving out anything they must keep private, such as work transactions.
- API keys and file passwords are kept in Windows Credential Manager. Other programs running under your Windows account could read them.
- While you ask questions, an unencrypted copy of the budget is on your PC. It is deleted 2 minutes after the last question, or as soon as you lock the budget or close Claude Desktop. After a crash or forced stop, it is deleted at the next start. Putting the PC to sleep can delay this, so lock first.
- A key can write to its budget, but this server only ever reads. If in doubt, revoke the key in Actual.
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
