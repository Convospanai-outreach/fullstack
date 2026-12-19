import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import yaml from "js-yaml";

// A deploy hook only starts a deploy. These run the workflow's own script against fakes.

const workflow = yaml.load(
  fs.readFileSync(path.resolve(import.meta.dirname, "../../.github/workflows/deploy-render.yml"), "utf8"),
);
const step = workflow.jobs.deploy.steps.find((s) => s.name === "Trigger Render deploy");

const SHA = "a".repeat(40);

// The app keeps reporting the previous commit for the first `after` health checks, as during a build.
const fakes = (running, after) => `
sleep() { :; }
git() { echo "git $*"; }
curl() {
  case "$*" in
    *POST*) echo "hook $*" ;;
    *) n=$(($(cat "$CHECKS") + 1)); echo "$n" > "$CHECKS"
       if [ "$n" -gt ${after} ]; then echo '{"status":"alive","commit":"${running}"}'; else echo '{"status":"alive","commit":"old"}'; fi ;;
  esac
}
`;

function deploy(running, after = 0) {
  const result = spawnSync("bash", ["-e"], {
    input: `CHECKS=$(mktemp); echo 0 > "$CHECKS"\n` + fakes(running, after) + step.run,
    env: { ...process.env, ...step.env, HOOK: "https://hook.example/x?key=k", SHA },
    encoding: "utf8",
  });
  return { status: result.status, log: result.stdout + result.stderr };
}

test("the commit is marked deployed once the app runs it", () => {
  const { status, log } = deploy(SHA, 3);
  assert.equal(status, 0, log);
  assert.match(log, new RegExp(`git tag -f render-deployed ${SHA}`));
  assert.match(log, /git push -f origin refs\/tags\/render-deployed/);
});

test("a deploy that never goes live fails the run and leaves the tag, so the next run retries", () => {
  const { status, log } = deploy("old");
  assert.notEqual(status, 0, log);
  assert.match(log, /::error::/);
  assert.doesNotMatch(log, /git tag|git push/);
});
