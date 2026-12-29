// Helper process: plays the part of another device that changes the budget. Test server only.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as api from "@actual-app/api";
import { loadConfig } from "../src/config.ts";
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "abm-"));
await api.init({ dataDir, serverURL: loadConfig().serverUrl, sessionToken: process.env.TEST_KEY!, verbose: false });
await api.downloadBudget(process.argv[2]);
await api.createPayee({ name: "Added elsewhere" });
await api.shutdown();
process.exit(0);
