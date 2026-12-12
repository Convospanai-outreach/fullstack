import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";

import yaml from "js-yaml";

import { pendingMigrationFiles } from "./pending-migrations.mjs";

// `prisma migrate deploy` applies every migration the database has not seen, not only the ones the deploying
// commit added. These check that the deploy scans exactly what Prisma reports as pending, and stops on anything
// it cannot read.

const DIR = "apps/api/prisma/migrations";
const onDisk = () => true;

const upToDate = "134 migrations found in prisma/migrations\n\nDatabase schema is up to date!\n";
const pending = (names) =>
  `134 migrations found in prisma/migrations\n\nFollowing migration${names.length > 1 ? "s" : ""} have not yet been applied:\n${names.join("\n")}\n\n` +
  "To apply migrations in development run prisma migrate dev.\nTo apply migrations in production run prisma migrate deploy.\n";

test("an up-to-date database has nothing to scan", () => {
  assert.deepEqual(pendingMigrationFiles({ output: upToDate, exitCode: 0, dir: DIR, exists: onDisk }), []);
});

test("every pending migration is listed, not only the newest", () => {
  const output = pending(["20261201000000_a", "20261202000000_b"]);
  assert.deepEqual(pendingMigrationFiles({ output, exitCode: 1, dir: DIR, exists: onDisk }), [
    `${DIR}/20261201000000_a/migration.sql`,
    `${DIR}/20261202000000_b/migration.sql`,
  ]);
});

test("a single pending migration (singular wording) is listed", () => {
  const output = pending(["20261201000000_a"]);
  assert.deepEqual(pendingMigrationFiles({ output, exitCode: 1, dir: DIR, exists: onDisk }), [
    `${DIR}/20261201000000_a/migration.sql`,
  ]);
});

test("output it cannot read stops the deploy instead of scanning nothing", () => {
  for (const [output, exitCode] of [
    ["Error: P1001: Can't reach database server\n", 1],
    ["", 1],
    ["", 0],
    ["something unexpected\n", 0],
    // A zero exit with a pending list is not something Prisma does; do not trust it.
    [pending(["20261201000000_a"]), 0],
  ]) {
    assert.throws(() => pendingMigrationFiles({ output, exitCode, dir: DIR, exists: onDisk }), /migrate status/, output);
  }
});

test("a pending list cut short (no closing line from Prisma) stops the deploy", () => {
  const whole = pending(["20261201000000_a", "20261202000000_b"]);
  const cut = whole.slice(0, whole.indexOf("\n\nTo apply migrations"));
  assert.ok(cut.length > 0 && cut.length < whole.length);
  assert.throws(() => pendingMigrationFiles({ output: cut, exitCode: 1, dir: DIR, exists: onDisk }), /migrate status/);
  assert.throws(
    () => pendingMigrationFiles({ output: cut.slice(0, -4), exitCode: 1, dir: DIR, exists: onDisk }),
    /migrate status/,
  );
});

test("a history that differs from the database needs a person, not a scan", () => {
  const output =
    "Your local migration history and the migrations table from your database are different:\n\n" +
    "The last common migration is: 20261101000000_x\n\nThe migration have not yet been applied:\n20261201000000_a\n";
  assert.throws(() => pendingMigrationFiles({ output, exitCode: 1, dir: DIR, exists: onDisk }), /migrate status/);
});

test("a pending migration whose file is missing stops the deploy", () => {
  const output = pending(["20261201000000_a"]);
  assert.throws(
    () => pendingMigrationFiles({ output, exitCode: 1, dir: DIR, exists: () => false }),
    /20261201000000_a/,
  );
});

// Prisma's wording when the database also has a row with no folder here (copied from deploy run 48799703682).
const diverged = (pendingNames, dbOnly) =>
  "135 migrations found in prisma/migrations\n" +
  "Your local migration history and the migrations table from your database are different:\n\n" +
  "The last common migration is: 20261208000001_instantly_warmup\n\n" +
  `The migration${pendingNames.length > 1 ? "s" : ""} have not yet been applied:\n${pendingNames.join("\n")}\n\n` +
  `The migration${dbOnly.length > 1 ? "s" : ""} from the database are not found locally in prisma/migrations:\n${dbOnly.join("\n")}\n`;

const KNOWN = "manual_add_landing_page_builder_tables";

test("the one known database-only row does not stop the deploy, and everything pending is still listed", () => {
  for (const names of [["20261210000000_a"], ["20261210000000_a", "20261211000000_b"]]) {
    for (const output of [diverged(names, [KNOWN]), diverged(names, [KNOWN]).replaceAll("\n", "\r\n")]) {
      assert.deepEqual(
        pendingMigrationFiles({ output, exitCode: 1, dir: DIR, exists: onDisk }),
        names.map((name) => `${DIR}/${name}/migration.sql`),
      );
    }
  }
});

test("any other database-only row still needs a person", () => {
  for (const dbOnly of [["20261209000000_applied_by_hand"], [KNOWN, "20261209000000_applied_by_hand"], [`${KNOWN}_2`]]) {
    const output = diverged(["20261210000000_a"], dbOnly);
    assert.throws(() => pendingMigrationFiles({ output, exitCode: 1, dir: DIR, exists: onDisk }), /a person has to look/, output);
  }
});

test("a diverged history cut short, or without a failing exit, stops the deploy", () => {
  const whole = diverged(["20261210000000_a", "20261211000000_b"], [KNOWN]);
  for (const [output, exitCode] of [
    [whole.slice(0, whole.indexOf("\n\nThe migration from the database")), 1],
    [whole.slice(0, -10), 1],
    [whole, 0],
  ]) {
    assert.throws(() => pendingMigrationFiles({ output, exitCode, dir: DIR, exists: onDisk }), /a person has to look/, output);
  }
});

test("a database-only list cut short stops the deploy", () => {
  const one = diverged(["20261210000000_a"], [KNOWN]);
  const two = diverged(["20261210000000_a"], [KNOWN, "20261209000000_applied_by_hand"]);
  for (const output of [
    // Nothing after the heading.
    one.slice(0, one.indexOf(KNOWN)) + "\n",
    // Plural heading, but only the first of the rows arrived.
    two.slice(0, two.indexOf("20261209000000_applied_by_hand")),
  ]) {
    assert.throws(() => pendingMigrationFiles({ output, exitCode: 1, dir: DIR, exists: onDisk }), /a person has to look/, output);
  }
});

test("a pending file missing behind the known row stops the deploy", () => {
  const output = diverged(["20261210000000_a"], [KNOWN]);
  assert.throws(() => pendingMigrationFiles({ output, exitCode: 1, dir: DIR, exists: () => false }), /20261210000000_a/);
});

// The workflow itself.
const workflow = yaml.load(
  fs.readFileSync(path.resolve(import.meta.dirname, "../../.github/workflows/deploy-oracle.yml"), "utf8"),
);
const steps = workflow.jobs.migrate.steps;
const indexOf = (predicate) => steps.findIndex(predicate);

test("the migrate job scans what is pending before it applies anything", () => {
  const status = indexOf((s) => s.run?.includes("prisma migrate status"));
  const scan = indexOf((s) => s.run?.includes("scan-destructive-migrations"));
  const deploy = indexOf((s) => s.run?.includes("prisma migrate deploy"));
  assert.ok(status >= 0 && scan >= 0 && deploy >= 0, "status, scan and deploy steps all exist");
  assert.ok(status < scan && scan < deploy, `order is status(${status}) < scan(${scan}) < deploy(${deploy})`);
});

test("the pending scan is blocking and honours the manual override", () => {
  const scan = steps.find((s) => s.run?.includes("scan-destructive-migrations"));
  assert.match(scan.if, /force_destructive_migration != 'true'/);
  assert.notEqual(scan["continue-on-error"], true);
});

test("the status step reads the database through the same secrets as the deploy step", () => {
  const status = steps.find((s) => s.run?.includes("prisma migrate status"));
  assert.equal(status.env.DATABASE_URL, "${{ secrets.DATABASE_URL }}");
  assert.equal(status.env.DIRECT_URL, "${{ secrets.DIRECT_URL }}");
});
