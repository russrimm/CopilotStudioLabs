/**
 * A stand-in for the `az` CLI, used by the tests through PORTAL_AZ_BIN (node) and PORTAL_AZ_BIN_ARGS (this file).
 * It never contacts Azure. What it does is chosen by environment variables:
 *
 *   FAKE_AZ_MODE  json (default: prints FAKE_AZ_JSON, or {"ok":true}), text (prints FAKE_AZ_TEXT), fail (stderr + exit 3),
 *                 badjson (prints text that is not JSON), hang (never finishes), stdin (prints "eof" once its input closes)
 *   FAKE_AZ_MS    wait this long first, like a slow deployment (default 0)
 *   FAKE_AZ_LOG   a file; each run appends one JSON line with the arguments it received
 */

import { appendFileSync } from "node:fs";

const args = process.argv.slice(2);
if (process.env.FAKE_AZ_LOG) appendFileSync(process.env.FAKE_AZ_LOG, `${JSON.stringify(args)}\n`);

const mode = process.env.FAKE_AZ_MODE || "json";
const wait = Number(process.env.FAKE_AZ_MS || 0);

function finish() {
  if (mode === "fail") {
    process.stderr.write("ERROR: fake az refused this command\n");
    process.exit(3);
  }
  if (mode === "badjson") process.stdout.write("this is not json");
  else if (mode === "text") process.stdout.write(process.env.FAKE_AZ_TEXT ?? "text output\n");
  else process.stdout.write(process.env.FAKE_AZ_JSON ?? '{"ok":true}');
}

if (mode === "hang") {
  setInterval(() => {}, 1000);
} else if (mode === "stdin") {
  process.stdin.resume();
  process.stdin.on("end", () => process.stdout.write("eof"));
} else {
  setTimeout(finish, wait);
}
