// Helper process: starts a slow read, reports when the copy is on disk, then either hangs or closes.
import { close, openOnce } from "../src/actual.ts";
import { loadConfig } from "../src/config.ts";
const [syncId, mode] = process.argv.slice(2);
const slow = openOnce(loadConfig(), { name: "x", syncId, key: process.env.TEST_KEY! }, undefined, async () => {
  process.stdout.write("open\n");
  await new Promise((r) => setTimeout(r, mode === "hang" ? 60_000 : 500));
});
slow.catch(() => {});
process.stdin.once("end", async () => {
  await close();
  process.exit(0);
});
process.stdin.resume();
