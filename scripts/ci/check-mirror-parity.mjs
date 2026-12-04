// Files copied between apps/api/src and apps/web/src that must stay identical are listed in
// mirror-manifest.json at the repo root. This check fails CI when a listed pair differs or one copy is missing.
// Line endings are ignored (CRLF and LF compare equal); every other byte must match.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export function loadManifest(repoRoot) {
  return JSON.parse(fs.readFileSync(path.join(repoRoot, "mirror-manifest.json"), "utf8"));
}

const read = (file) => fs.readFileSync(file, "utf8").replace(/\r\n/g, "\n");

export function findMirrorMismatches(repoRoot, manifest) {
  const [rootA, rootB] = manifest.roots;
  const problems = [];
  for (const file of manifest.files) {
    const a = path.join(repoRoot, rootA, file);
    const b = path.join(repoRoot, rootB, file);
    const missing = [[rootA, a], [rootB, b]].find(([, p]) => !fs.existsSync(p));
    if (missing) problems.push({ file, problem: `missing in ${missing[0]}` });
    else if (read(a) !== read(b)) problems.push({ file, problem: "differs" });
  }
  return problems;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
  const manifest = loadManifest(repoRoot);
  const problems = findMirrorMismatches(repoRoot, manifest);
  if (problems.length) {
    console.error(`Mirrored files out of step (${manifest.roots.join(" vs ")}):`);
    for (const p of problems) console.error(`  ${p.file}: ${p.problem}`);
    console.error("Make the same change in both copies, or remove the file from mirror-manifest.json if it should differ.");
    process.exit(1);
  }
  console.log(`Mirror parity OK: ${manifest.files.length} pairs identical.`);
}
