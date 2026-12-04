import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";

import { findMirrorMismatches, loadManifest } from "./check-mirror-parity.mjs";

// Files listed in mirror-manifest.json exist in both apps/api/src and apps/web/src and must stay identical.

const made = [];
after(() => {
  for (const dir of made) fs.rmSync(dir, { recursive: true, force: true });
});

function scratch(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "mirror-parity-"));
  made.push(root);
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

test("fails when files differ only in malformed UTF-8 bytes", () => {
  const root = scratch({ "a/lib/gate.ts": Buffer.from([0x61, 0xff, 0x0a]), "b/lib/gate.ts": Buffer.from([0x61, 0xfe, 0x0a]) });
  assert.deepEqual(findMirrorMismatches(root, manifest), [{ file: "lib/gate.ts", problem: "differs" }]);
});

test("refuses a manifest that names the same root twice", () => {
  const root = scratch({ "a/lib/gate.ts": "x\n" });
  assert.throws(() => findMirrorMismatches(root, { roots: ["a", "a/"], files: ["lib/gate.ts"] }), /two different directories/);
  assert.throws(() => findMirrorMismatches(root, { roots: ["a"], files: ["lib/gate.ts"] }), /two different directories/);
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
