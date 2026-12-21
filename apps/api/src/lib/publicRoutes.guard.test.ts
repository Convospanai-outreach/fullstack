import { describe, expect, it } from "vitest";
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";

// Every route under a public gateway prefix skips the session gate, so each one must either do its
// own auth (marker below) or be on the reviewed list of intentionally public routes. A new route
// under a public prefix that does neither fails here and must be reviewed.
const ROUTES = path.resolve(__dirname, "../../routes");
const PUBLIC_DIRS = [
    "webhooks", "auth", "health", "metrics", "scheduler", "checkout/session", "checkout/public-products",
    "billing/plans", "email/unsubscribe", "extension", "landing-agent/public", "edge",
    "integrations/google/oauth/callback", "integrations/google/pubsub",
];
const AUTH_MARKER = /getCurrentContext|authorize|validateExtensionAuth|verif|signature|secret|token|apiKey|authorization|checkTeamPermission|hmac|session/i;

// Reviewed: public by design, or auth lives in the module the route re-exports.
const REVIEWED_PUBLIC = new Set([
    "webhooks/netjana-intel/route.ts", // re-exports handler that calls authorizeApiKey
    "auth/sso/check/route.ts",
    "checkout/public-products/[id]/route.ts",
    "billing/plans/route.ts",
    "email/unsubscribe/[trackingId]/route.ts",
    "landing-agent/public/[slug]/page/route.ts",
    "landing-agent/public/[slug]/event/route.ts",
    "landing-agent/public/[slug]/lead/route.ts",
    "integrations/google/oauth/callback/route.ts",
]);

function routeFiles(dir: string): string[] {
    let out: string[] = [];
    let entries: string[] = [];
    try { entries = readdirSync(dir); } catch { return out; }
    for (const name of entries) {
        const full = path.join(dir, name);
        if (statSync(full).isDirectory()) out = out.concat(routeFiles(full));
        else if (name === "route.ts") out.push(full);
    }
    return out;
}

describe("public gateway prefixes", () => {
    it("every route under them authenticates itself or is on the reviewed list", () => {
        const unreviewed: string[] = [];
        for (const d of PUBLIC_DIRS) {
            for (const file of routeFiles(path.join(ROUTES, d))) {
                const rel = path.relative(ROUTES, file).split(path.sep).join("/");
                if (REVIEWED_PUBLIC.has(rel)) continue;
                if (!AUTH_MARKER.test(readFileSync(file, "utf8"))) unreviewed.push(rel);
            }
        }
        expect(unreviewed).toEqual([]);
    });

    it("reviewed list has no stale entries", () => {
        for (const rel of REVIEWED_PUBLIC) {
            expect(() => statSync(path.join(ROUTES, rel))).not.toThrow();
        }
    });
});
