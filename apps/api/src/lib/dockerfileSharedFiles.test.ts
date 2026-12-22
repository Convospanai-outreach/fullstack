import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

const API = join(__dirname, "../..");

function sources(dir: string): string[] {
    return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
        if (["node_modules", "dist", "__tests__"].includes(entry.name)) return [];
        const path = join(dir, entry.name);
        if (entry.isDirectory()) return sources(path);
        return /\.ts$/.test(entry.name) && !/\.test\.ts$/.test(entry.name) ? [path] : [];
    });
}

// The runtime image copies shared files from packages/db one at a time, so a missing
// COPY line only shows up as a crash when the container boots.
describe("apps/api Dockerfile", () => {
    it("copies every packages/db file the API imports", () => {
        const imported = new Set(
            sources(API).flatMap((file) =>
                [...readFileSync(file, "utf8").matchAll(/["'](?:\.\.\/)+packages\/db\/([\w-]+)["']/g)].map((match) => match[1]),
            ),
        );
        // The shared files import each other too; a Set visits what is added while it is walked.
        for (const name of imported) {
            const shared = readFileSync(join(API, "../../packages/db", `${name}.ts`), "utf8");
            for (const match of shared.matchAll(/from ["']\.\/([\w-]+)["']/g)) imported.add(match[1]);
        }
        const dockerfile = readFileSync(join(API, "Dockerfile"), "utf8");

        expect(imported.size).toBeGreaterThan(0);
        expect([...imported].filter((name) => !dockerfile.includes(`/repo/packages/db/${name}.ts `))).toEqual([]);
    });
});
