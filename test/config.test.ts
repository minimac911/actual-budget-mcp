import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { loadConfig } from "../src/config.ts";

const load = (settings: unknown) => {
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "abm-")), "settings.json");
  fs.writeFileSync(file, JSON.stringify(settings));
  return loadConfig(file);
};

test("accepts https, and http only on this computer", () => {
  assert.equal(load({ serverUrl: "https://a.example" }).serverUrl, "https://a.example");
  load({ serverUrl: "http://localhost:5006" });
  for (const serverUrl of ["http://a.example", "http://localhost.evil.example", "ftp://localhost", "nope"])
    assert.throws(() => load({ serverUrl }), /serverUrl/, serverUrl);
});

test("a missing file explains what to do", () => {
  assert.throws(() => loadConfig("nowhere.json"), /settings.example.json/);
});
