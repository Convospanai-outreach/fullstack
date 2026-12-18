import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const read = (file: string) => readFileSync(path.join(__dirname, "../..", file), "utf8");

// A sentence that says the product does it. Describing blind indexing as a design is fine.
const PRODUCT_CLAIM = /\b(we|CraftMyFunnel)\b[^.\n]*\bblind[- ]index/i;

// Lead contact details are stored as plain text, so no page may say the product encrypts or blind-indexes them.
describe("encryption claims", () => {
    it.each([
        "we utilize **HMAC-SHA256 Blind Indexing**",
        "CraftMyFunnel uses HMAC blind indexing for leads",
        "CraftMyFunnel blind-indexes lead data",
        "how CraftMyFunnel implements enterprise security, blind indexing",
    ])("recognises the claim: %s", (claim) => {
        expect(claim).toMatch(PRODUCT_CLAIM);
    });

    it.each([
        "content/blog/how-to-build-a-sovereign-ai-pipeline-for-enterprise-outbound-sales.md",
        "content/llms.txt",
        "content/llms-full.txt",
    ])("makes no blind-indexing claim in %s", (file) => {
        expect(read(file)).not.toMatch(PRODUCT_CLAIM);
    });

    it("keeps the post's disclaimer and keeps the security page silent on it", () => {
        const post = read("content/blog/how-to-build-a-sovereign-ai-pipeline-for-enterprise-outbound-sales.md");
        expect(post).toContain("not as how CraftMyFunnel stores leads today");
        expect(read("src/app/docs/security-architecture/page.tsx")).not.toMatch(/blind|HMAC/i);
    });
});
