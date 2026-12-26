import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SRC = path.resolve(__dirname, "../../src");

// Nothing imports these, so they are never shown.
const UNUSED = new Set([
    "modules/admin/ui/AuditPage.tsx",
    "modules/billing/ui/BillingPage.tsx",
    "modules/profile/ui/ProfilePage.tsx",
    "modules/team/ui/TeamSettingsPage.tsx",
]);

// `foreground` is the text colour, so text on a page painted with it cannot be seen. Use bg-background.
const paintsPageInTextColour = (line: string) => /\bmin-h-screen\b/.test(line) && /(?<![\w:-])bg-foreground(?![\w/-])/.test(line);

describe("page backgrounds", () => {
    it("are never the text colour", () => {
        const found = readdirSync(SRC, { recursive: true, encoding: "utf8" })
            .map((file) => file.replaceAll("\\", "/"))
            .filter((file) => file.endsWith(".tsx") && !UNUSED.has(file))
            .filter((file) => readFileSync(path.join(SRC, file), "utf8").split("\n").some(paintsPageInTextColour));
        expect(found).toEqual([]);
    });
});
