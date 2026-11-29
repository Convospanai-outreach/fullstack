import { describe, expect, it } from "vitest";
import robots, { getRobotsTxt, CONTENT_SIGNAL, AI_SEARCH_CRAWLERS, AI_TRAINING_CRAWLERS } from "../../src/app/robots";
import sitemap from "../../src/app/sitemap";
import { GET as getLlmsTxt } from "../../src/app/llms.txt/route";
import { GET as getLlmsFullTxt } from "../../src/app/llms-full.txt/route";

describe("Generative Engine Optimization (GEO) & AI Search Readiness", () => {
    describe("robots.ts AI crawler rules", () => {
        it("lets AI search and answer crawlers read public pages", () => {
            const result = robots();
            expect(result.sitemap).toBeDefined();

            const rulesList = Array.isArray(result.rules) ? result.rules : [result.rules];
            const searchRule = rulesList.find((r) => Array.isArray(r.userAgent) && r.userAgent.includes("OAI-SearchBot"));
            expect(searchRule).toBeDefined();
            for (const bot of ["OAI-SearchBot", "ChatGPT-User", "PerplexityBot", "Claude-SearchBot", "Claude-User", "Bingbot"]) {
                expect(searchRule?.userAgent).toContain(bot);
            }
            expect(searchRule?.disallow).toEqual(["/admin", "/dashboard", "/settings", "/api"]);

            const allowed = Array.isArray(searchRule?.allow) ? searchRule?.allow : [searchRule?.allow];
            for (const path of ["/llms.txt", "/llms-full.txt", "/pricing", "/docs", "/industries", "/vs", "/google-api-disclosure", "/data-deletion"]) {
                expect(allowed).toContain(path);
            }
        });

        it("blocks AI training crawlers from the whole site", () => {
            const rulesList = [robots().rules].flat();
            const trainingRule = rulesList.find((r) => Array.isArray(r.userAgent) && r.userAgent.includes("GPTBot"));
            for (const bot of ["GPTBot", "ClaudeBot", "Google-Extended", "CCBot", "Applebot-Extended", "Meta-ExternalAgent"]) {
                expect(trainingRule?.userAgent).toContain(bot);
            }
            expect(trainingRule?.disallow).toBe("/");
            expect(AI_TRAINING_CRAWLERS.filter((bot) => AI_SEARCH_CRAWLERS.includes(bot))).toEqual([]);

            const txt = getRobotsTxt();
            const trainingGroup = txt.slice(txt.indexOf("User-Agent: GPTBot"));
            expect(trainingGroup.split("\n\n")[0]).toMatch(/\nDisallow: \/$/);
        });

        it("declares read-and-cite, no-training Content-Signal directives in robots.txt output", () => {
            const txt = getRobotsTxt();
            expect(CONTENT_SIGNAL).toBe("search=yes, ai-input=yes, ai-train=no");
            expect(txt).toContain("Content-Signal: search=yes, ai-input=yes, ai-train=no");
            expect(txt).not.toContain("ai-train=yes");
        });
    });

    describe("sitemap.ts canonical URLs", () => {
        it("includes all public platform, comparison, use-case, and compliance routes", () => {
            const urls = sitemap();
            expect(urls.length).toBeGreaterThanOrEqual(28);

            const urlStrings = urls.map((u) => u.url);
            expect(urlStrings.some((u) => u.endsWith("/pricing"))).toBe(true);
            expect(urlStrings.some((u) => u.endsWith("/industries"))).toBe(true);
            expect(urlStrings.some((u) => u.endsWith("/industries/gcc-services"))).toBe(true);
            expect(urlStrings.some((u) => u.endsWith("/industries/cybersecurity"))).toBe(true);
            expect(urlStrings.some((u) => u.endsWith("/docs"))).toBe(true);
            expect(urlStrings.some((u) => u.endsWith("/docs/governed-outreach"))).toBe(true);
            expect(urlStrings.some((u) => u.endsWith("/docs/deliverability-guardrails"))).toBe(true);
            expect(urlStrings.some((u) => u.endsWith("/docs/security-architecture"))).toBe(true);
            expect(urlStrings.some((u) => u.endsWith("/docs/api"))).toBe(true);
            expect(urlStrings.some((u) => u.endsWith("/vs"))).toBe(true);
            expect(urlStrings.some((u) => u.endsWith("/vs/apollo"))).toBe(true);
            expect(urlStrings.some((u) => u.endsWith("/vs/instantly"))).toBe(true);
            expect(urlStrings.some((u) => u.endsWith("/vs/lemlist"))).toBe(true);
            expect(urlStrings.some((u) => u.endsWith("/google-api-disclosure"))).toBe(true);
            expect(urlStrings.some((u) => u.endsWith("/data-deletion"))).toBe(true);
            expect(urlStrings.some((u) => u.endsWith("/help"))).toBe(true);
        });

        it("does not list /governance, which is an auth-gated dashboard page (F-24)", () => {
            const urlStrings = sitemap().map((u) => u.url);
            expect(urlStrings.some((u) => u.endsWith("/governance"))).toBe(false);
        });
    });

    describe("/llms.txt Route Handler", () => {
        it("returns HTTP 200 with text/markdown Content-Type and CORS headers", async () => {
            const response = await getLlmsTxt();
            expect(response.status).toBe(200);
            expect(response.headers.get("Content-Type")).toContain("text/markdown");
            expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
            expect(response.headers.get("Cache-Control")).toContain("public");

            const text = await response.text();
            expect(text).toContain("# CraftMyFunnel");
            expect(text).toContain("Governed Multi-Channel Outreach");
            expect(text).toContain("https://craftmyfunnel.live/docs");
        });
    });

    describe("/llms-full.txt Route Handler", () => {
        it("returns HTTP 200 with full architecture specifications and CORS headers", async () => {
            const response = await getLlmsFullTxt();
            expect(response.status).toBe(200);
            expect(response.headers.get("Content-Type")).toContain("text/markdown");
            expect(response.headers.get("Access-Control-Allow-Origin")).toBe("*");
            expect(response.headers.get("Cache-Control")).toContain("public");

            const text = await response.text();
            expect(text).toContain("# CraftMyFunnel — Full System & Architecture Specification");
            expect(text).toContain("Canonical Public Resources");
        });
    });
});
