import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

// The REST reference is hand-written. This holds each curl example against the route apps/api really serves.
const page = readFileSync(join(__dirname, "../../src/app/docs/api/page.tsx"), "utf8");
const routes = join(__dirname, "../../../api/routes");
const blocks = page.split(/\n {4}\{\n/).filter((block) => block.includes("example: `curl"));

describe("REST API reference", () => {
    it("has one example per endpoint", () => {
        expect(blocks.length).toBeGreaterThanOrEqual(5);
    });

    it("calls a method and path that apps/api serves, on the API host", () => {
        for (const block of blocks) {
            const method = /method: "(\w+)"/.exec(block)![1];
            const url = /"(https?:\/\/[^"]+)"`/.exec(block)![1]!;
            expect(url).toMatch(/^https:\/\/api\.craftmyfunnel\.live\/v1\//);
            const route = join(routes, new URL(url).pathname.replace(/\/wf_[^/]+\//, "/[id]/"), "route.ts");
            expect(existsSync(route), `${method} ${url}`).toBe(true);
            expect(readFileSync(route, "utf8")).toMatch(new RegExp(`export async function ${method}\\b`));
        }
    });

    it("sends the fields those routes read", () => {
        expect(page).toContain('"entityId": "lead_123"');
        expect(page).toContain("campaignId=");
        expect(page).not.toContain("dealValue");
    });
});
