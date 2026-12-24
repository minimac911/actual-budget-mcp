# Actual Budget for Claude Desktop (private, read-only)

Lets Claude Desktop read your Actual Budget. It cannot add, change or delete anything.

## Set up on Windows

1. Install Node.js LTS (version 22 or newer) from https://nodejs.org if `node -v` shows nothing or an older version.
2. Unzip this folder somewhere permanent that is not synced to OneDrive, such as `C:\Users\you\actual-budget-mcp`.
3. In that folder, open a terminal (type `cmd` in the File Explorer address bar) and run:

       npm ci
       node setup.js

   Setup asks for your server address and password, tests them and lets you pick the budget.
4. Setup prints a block of text. In Claude Desktop, open Settings > Developer > Edit Config and add it. Keep anything already in the file.
5. Quit Claude Desktop fully (right-click its tray icon > Quit), then open it again.
6. Start a new chat that runs on your computer and ask: "Which budget categories are overspent this month?"

## Good to know

- Your password is stored unencrypted in `settings.json`, and a copy of your budget is kept in `data`. Do not share, sync or commit either one.
- What Claude looks up is sent to Anthropic as part of your chat. Everything else stays on your computer.
- Data refreshes from your server at most once a minute.
- Security updates to the packages do not install themselves.

## If something goes wrong

- **"network-failure"**: check that the server address opens in your browser on this computer.
- **Self-signed HTTPS certificate**: before setup, run `set NODE_EXTRA_CA_CERTS=C:\path\to\certificate.pem`, and add `"env": { "NODE_EXTRA_CA_CERTS": "C:\\path\\to\\certificate.pem" }` to the Claude Desktop entry.
- **"out-of-sync-migrations"** after updating Actual: run `npm install @actual-app/api@latest`.
- **Your password or budget changed**: run `node setup.js` again.

To remove it, delete the entry from the Claude Desktop config, then delete this folder.
