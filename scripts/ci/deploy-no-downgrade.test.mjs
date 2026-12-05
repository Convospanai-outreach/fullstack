import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import yaml from "js-yaml";

// Image builds can finish out of order, so the deploy for an older commit can run after a newer one.
// These run the workflow's own scripts against fakes.

const workflow = yaml.load(
  fs.readFileSync(path.resolve(import.meta.dirname, "../../.github/workflows/deploy-oracle.yml"), "utf8"),
);
const steps = workflow.jobs.deploy.steps;
const sshStep = steps.find((s) => s.uses?.startsWith("appleboy/ssh-action"));
const newerStep = steps.find((s) => s.id === "newer");

const FAKE_HOST = `
cd() { :; }
sleep() { :; }
docker() {
  case "$1" in
    inspect)
      case "$2" in
        *Config.Image*) if [ -n "$RUNNING_TAG" ]; then echo "ghcr.io/o/r/api:$RUNNING_TAG"; else return 1; fi ;;
        *) echo healthy ;;
      esac ;;
    compose) echo "compose $2 $IMAGE_TAG" ;;
  esac
}
`;

function deployOnHost({ deploying, running, newer }) {
  const result = spawnSync("bash", [], {
    input: FAKE_HOST + sshStep.with.script,
    env: { ...process.env, IMAGE_TAG: deploying, RUNNING_TAG: running, NEWER_TAGS: newer, CONTAINER: "api-main", HEALTH_CHECK: "http" },
    encoding: "utf8",
  });
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return result.stdout;
}

test("a host already running a newer commit is left alone", () => {
  const log = deployOnHost({ deploying: "sha-aaaaaaa", running: "sha-ccccccc", newer: "sha-bbbbbbb,sha-ccccccc" });
  assert.doesNotMatch(log, /compose/);
  assert.match(log, /::notice::.*sha-ccccccc.*sha-aaaaaaa/);
});

test("a host running an older commit, the same one, or nothing is deployed to", () => {
  for (const running of ["sha-0000000", "sha-aaaaaaa", ""]) {
    const log = deployOnHost({ deploying: "sha-aaaaaaa", running, newer: "sha-bbbbbbb" });
    assert.match(log, /compose up sha-aaaaaaa/, `running=${running}`);
  }
});

test("with no newer commit on main, such as a manual run, it deploys", () => {
  assert.match(deployOnHost({ deploying: "sha-aaaaaaa", running: "sha-0000000", newer: "" }), /compose up sha-aaaaaaa/);
});

async function newerTags(commits) {
  const AsyncFunction = Object.getPrototypeOf(async () => {}).constructor;
  const calls = [];
  const outputs = {};
  const github = { rest: { repos: { compareCommits: async (args) => (calls.push(args), { data: { commits } }) } } };
  process.env.DEPLOY_SHA = "a".repeat(40);
  await new AsyncFunction("github", "context", "core", newerStep.with.script)(
    github,
    { repo: { owner: "o", repo: "r" } },
    { setOutput: (name, value) => (outputs[name] = value) },
  );
  return { calls, tags: outputs.tags };
}

test("the newer tags are the commits main has beyond the one being deployed", async () => {
  const { calls, tags } = await newerTags([{ sha: "b".repeat(40) }, { sha: "c".repeat(40) }]);
  assert.deepEqual(calls, [{ owner: "o", repo: "r", base: "a".repeat(40), head: "main" }]);
  assert.equal(tags, "sha-bbbbbbb,sha-ccccccc");
  assert.equal((await newerTags([])).tags, "");
});

test("the SSH step is given the newer tags", () => {
  assert.equal(newerStep.env.DEPLOY_SHA, "${{ needs.resolve-sha.outputs.sha }}");
  assert.equal(sshStep.env.NEWER_TAGS, "${{ steps.newer.outputs.tags }}");
  assert.ok(sshStep.with.envs.split(",").includes("NEWER_TAGS"));
});
