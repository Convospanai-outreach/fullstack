import fs from "node:fs";
import path from "node:path";

// Rows in production's _prisma_migrations that have no folder here, on purpose. Only add one after checking what
// wrote it: any other database-only row stops the deploy.
const KNOWN_DATABASE_ONLY = new Set([
  // Written by the out-of-band `prisma db push` of 2026-09-11 (OPEN-333). Its tables are in the repo as
  // 20261019120000_landing_tables_baseline.
  "manual_add_landing_page_builder_tables",
]);

// Turns the output of `prisma migrate status` into the migration.sql files `prisma migrate deploy` is about to
// apply, so the deploy can scan those instead of only the files the deploying commit added. Anything it cannot
// read is an error: scanning nothing would look the same as "nothing is pending".
export function pendingMigrationFiles({ output, exitCode, dir, exists = fs.existsSync }) {
  const fail = (why) => {
    throw new Error(`Cannot tell which migrations are pending (${why}). prisma migrate status said:\n${output}`);
  };

  const names = (list) =>
    list
      .split("\n")
      .map((name) => name.trim())
      .filter(Boolean);
  const files = (list) =>
    names(list).map((name) => {
      const file = `${dir}/${name}/migration.sql`;
      if (!exists(file)) fail(`${name} is pending but ${file} is not in this checkout`);
      return file;
    });

  // Prisma reports this only when something is pending and the database also has a row with no folder here.
  // The second heading is what shows the pending list above it is complete.
  if (/\bdifferent\b/.test(output) && /migrations table from your database/.test(output)) {
    const diverged = output
      .replaceAll("\r\n", "\n")
      .match(
        /The migrations? have not yet been applied:\n([^\n]+(?:\n[^\n]+)*)\n\nThe migration(s?) from the database are not found locally in prisma\/migrations:\n([\s\S]+)$/,
      );
    // Prisma says "migrations" only for two or more, so a heading that disagrees with the list means it was cut.
    const dbOnly = diverged ? names(diverged[3]) : [];
    const complete = dbOnly.length > 0 && (diverged[2] === "s") === dbOnly.length > 1;
    if (exitCode !== 1 || !complete || !dbOnly.every((name) => KNOWN_DATABASE_ONLY.has(name))) {
      fail("the local migration history and the database history differ; a person has to look");
    }
    return files(diverged[1]);
  }

  if (exitCode === 0) {
    if (!/Database schema is up to date!/.test(output)) fail("exit 0 without the up-to-date message");
    return [];
  }

  // Prisma ends the list with a blank line and "To apply migrations in development/production run ...". Without
  // that the output may have been cut short, and a short list would let migrate deploy apply unscanned migrations.
  const match = output.match(
    /Following migrations? have not yet been applied:\n([^\n]+(?:\n[^\n]+)*)\n\nTo apply migrations in (?:development|production) run/,
  );
  if (!match) fail(`exit ${exitCode} without a complete pending list`);

  return files(match[1]);
}

// CLI: node pending-migrations.mjs <status-output-file> <exit-code> <migrations-dir>
// Prints the pending files comma-separated (empty line when none), the form scan-destructive-migrations.ts reads.
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(import.meta.filename)) {
  const [file, exitCode, dir] = process.argv.slice(2);
  try {
    const output = fs.readFileSync(file, "utf8");
    console.log(pendingMigrationFiles({ output, exitCode: Number(exitCode), dir }).join(","));
  } catch (err) {
    console.error(`::error::${String(err.message).split("\n")[0]}`);
    console.error(err.message);
    process.exit(1);
  }
}
