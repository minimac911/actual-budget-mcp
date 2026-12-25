import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { readJSON, atomicWriteJSON, withFileLock } from "./store.js";

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), "abmcp-store-"));

test("readJSON returns undefined for a missing file", () => {
  const dir = tmp();
  assert.equal(readJSON(path.join(dir, "nope.json")), undefined);
});

test("atomicWriteJSON writes and readJSON reads it back, creating parent dirs", () => {
  const file = path.join(tmp(), "nested", "data.json");
  atomicWriteJSON(file, { hello: "world" });
  assert.deepEqual(readJSON(file), { hello: "world" });
  assert.equal(fs.readdirSync(path.dirname(file)).some((f) => f.endsWith(".tmp")), false);
});

test("withFileLock serialises concurrent writers to the same counter", async () => {
  const file = path.join(tmp(), "counter.json");
  atomicWriteJSON(file, { n: 0 });
  const increment = () =>
    withFileLock(file, () => {
      const data = readJSON(file);
      data.n += 1;
      atomicWriteJSON(file, data);
    });
  await Promise.all(Array.from({ length: 10 }, increment));
  assert.equal(readJSON(file).n, 10);
});

test("withFileLock removes a stale lock file instead of hanging forever", async () => {
  const file = path.join(tmp(), "stale.json");
  atomicWriteJSON(file, { ok: true });
  const lockPath = `${file}.lock`;
  fs.mkdirSync(path.dirname(lockPath), { recursive: true });
  fs.closeSync(fs.openSync(lockPath, "w"));
  const old = Date.now() - 60_000;
  fs.utimesSync(lockPath, old / 1000, old / 1000);
  let ran = false;
  await withFileLock(file, () => {
    ran = true;
  });
  assert.equal(ran, true);
});
