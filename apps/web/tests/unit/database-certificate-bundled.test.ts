import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const webRoot = path.resolve(__dirname, "..", "..");

// DATABASE_URL names the Supabase root certificate by path (sslrootcert=./certs/prod-ca-2021.crt), so the
// build cannot see that the code reads it. Left out of the Vercel functions, every query failed with ENOENT.
describe("database certificate", () => {
    it("is shipped with every server route", () => {
        const includes = JSON.parse(execFileSync(
            process.execPath,
            [
                "--input-type=module",
                "-e",
                "const m = await import('./next.config.mjs'); process.stdout.write(JSON.stringify(m.default.outputFileTracingIncludes ?? {}));",
            ],
            { cwd: webRoot, encoding: "utf8" },
        ));
        expect(includes["/*"]).toContain("./certs/prod-ca-2021.crt");
        expect(existsSync(path.join(webRoot, "certs/prod-ca-2021.crt"))).toBe(true);
    }, 30_000);
});
