import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { findMirrorMismatches, loadManifest } from "./check-mirror-parity.mjs";

// Files listed in mirror-manifest.json exist in both apps/api/src and apps/web/src and must stay identical.

function scratch(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mirror-parity-"));
  for (const [rel, body] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), body);
  }
  return root;
}

const manifest = { roots: ["a", "b"], files: ["lib/gate.ts"] };

test("passes when every listed pair is identical", () => {
  const root = scratch({ "a/lib/gate.ts": "export const x = 1;\n", "b/lib/gate.ts": "export const x = 1;\n" });
  assert.deepEqual(findMirrorMismatches(root, manifest), []);
});

test("ignores CRLF versus LF line endings", () => {
  const root = scratch({ "a/lib/gate.ts": "a\r\nb\r\n", "b/lib/gate.ts": "a\nb\n" });
  assert.deepEqual(findMirrorMismatches(root, manifest), []);
});

test("fails when a listed pair differs", () => {
  const root = scratch({ "a/lib/gate.ts": "export const x = 1;\n", "b/lib/gate.ts": "export const x = 2;\n" });
  assert.deepEqual(findMirrorMismatches(root, manifest), [{ file: "lib/gate.ts", problem: "differs" }]);
});

test("fails when one copy is missing", () => {
  const root = scratch({ "a/lib/gate.ts": "export const x = 1;\n" });
  assert.deepEqual(findMirrorMismatches(root, manifest), [{ file: "lib/gate.ts", problem: "missing in b" }]);
});

test("the repo's own manifest lists only pairs that are identical today", () => {
  const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  const real = loadManifest(repo);
  assert.ok(real.files.length > 0);
  assert.deepEqual(findMirrorMismatches(repo, real), []);
});
