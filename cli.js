// Tiny terminal prompt helper shared by setup.js and privacy-admin.js.
import readline from "node:readline";
import { Writable } from "node:stream";

export const say = (t = "") => process.stdout.write(t + "\n");
let hide = false;
const output = new Writable({
  write(c, e, cb) {
    if (!hide) process.stdout.write(c, e);
    cb();
  },
});
const rl = readline.createInterface({
  input: process.stdin,
  output,
  terminal: process.stdin.isTTY,
});
const lines = rl[Symbol.asyncIterator]();
export async function ask(question, secret = false) {
  process.stdout.write(question);
  hide = secret;
  const { value } = await lines.next();
  hide = false;
  if (secret) say();
  return value ?? "";
}
