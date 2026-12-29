import fs from "node:fs";
import path from "node:path";
import * as z from "zod";

const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]"]);

const Settings = z.object({
  serverUrl: z.url({ protocol: /^https?$/ }).refine(
    (u) => {
      if (!URL.canParse(u)) return false;
      const url = new URL(u);
      return url.protocol === "https:" || LOCAL.has(url.hostname);
    },
    { error: "must be a full address starting with https:// (plain http is only allowed on this computer)", abort: true },
  ),
});

export type Config = { serverUrl: string; dataDir: string };

const defaultPath = path.join(import.meta.dirname, "..", "settings.json");

export function loadConfig(file = process.env.ACTUAL_MCP_SETTINGS ?? defaultPath): Config {
  let raw: unknown;
  try {
    raw = JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    throw new Error("settings.json is missing or is not valid JSON. Copy settings.example.json to start.");
  }
  const parsed = Settings.safeParse(raw);
  if (!parsed.success) throw new Error(`settings.json: ${z.prettifyError(parsed.error)}`);
  return { serverUrl: parsed.data.serverUrl, dataDir: path.join(path.dirname(path.resolve(file)), "data") };
}
