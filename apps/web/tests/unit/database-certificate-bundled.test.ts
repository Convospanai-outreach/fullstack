import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { describe, expect, it } from "vitest";

// The matcher and options next build applies to these keys: `contains` lets "/*" cover nested routes.
const picomatch = createRequire(__filename)("next/dist/compiled/picomatch");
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
        const filesFor = (route: string) => Object.keys(includes)
            .filter((key) => picomatch(key, { dot: true, contains: true })(route))
            .flatMap((key) => includes[key]);
        for (const route of ["/dashboard", "/api/health", "/api/auth/[...nextauth]", "/api/leads/[id]/timeline"]) {
            expect(filesFor(route), route).toContain("./certs/prod-ca-2021.crt");
        }
        expect(existsSync(path.join(webRoot, "certs/prod-ca-2021.crt"))).toBe(true);
    }, 30_000);
});
