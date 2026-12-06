import fs from "node:fs";
import path from "node:path";

// Turns the output of `prisma migrate status` into the migration.sql files `prisma migrate deploy` is about to
// apply, so the deploy can scan those instead of only the files the deploying commit added. Anything it cannot
// read is an error: scanning nothing would look the same as "nothing is pending".
export function pendingMigrationFiles({ output, exitCode, dir, exists = fs.existsSync }) {
  const fail = (why) => {
    throw new Error(`Cannot tell which migrations are pending (${why}). prisma migrate status said:\n${output}`);
  };

  if (/\bdifferent\b/.test(output) && /migrations table from your database/.test(output)) {
    fail("the local migration history and the database history differ; a person has to look");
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

  return match[1]
    .split("\n")
    .map((name) => name.trim())
    .filter(Boolean)
    .map((name) => {
      const file = `${dir}/${name}/migration.sql`;
      if (!exists(file)) fail(`${name} is pending but ${file} is not in this checkout`);
      return file;
    });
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
