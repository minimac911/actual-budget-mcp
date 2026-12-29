import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { close, removeLeftovers } from "./actual.ts";
import { loadConfig } from "./config.ts";
import { expireUnlocks } from "./secrets.ts";
import { createServer } from "./tools.ts";

// Never print error details here: they could contain budget data, and clients keep stderr in log files.
process.on("unhandledRejection", () => process.stderr.write("Internal error in a background task.\n"));

let stopping = false;
async function stop() {
  if (stopping) return;
  stopping = true;
  await close();
  process.exit(0);
}
process.stdin.once("end", stop);
process.stdin.once("close", stop);
process.once("SIGINT", stop);
process.once("SIGTERM", stop);

try {
  const config = loadConfig();
  removeLeftovers(config);
  expireUnlocks(config.serverUrl);
  await createServer(config).connect(new StdioServerTransport());
} catch (error) {
  process.stderr.write(`${(error as Error).message}\n`);
  process.exit(1);
}
