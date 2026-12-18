import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(path.join(__dirname, "../..", file), "utf8");

// Lead contact details are stored as plain text, so no page may say the product encrypts or blind-indexes them.
describe("encryption claims", () => {
    it("does not say CraftMyFunnel blind-indexes lead data", () => {
        const post = read("content/blog/how-to-build-a-sovereign-ai-pipeline-for-enterprise-outbound-sales.md");
        expect(post).not.toMatch(/we utilize|CraftMyFunnel implements [^.]*blind index/i);
        expect(post).toContain("not as how CraftMyFunnel stores leads today");
        expect(read("src/app/docs/security-architecture/page.tsx")).not.toMatch(/blind|HMAC/i);
    });
});
