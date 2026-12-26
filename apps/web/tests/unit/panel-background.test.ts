import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SRC = path.resolve(__dirname, "../../src");

const SKIPPED = new Set([
    // Pages in use that still paint their root this way; take each one off this list when it is fixed.
    "modules/admin/ui/InvitesPage.tsx",
    "modules/admin/ui/RateLimitPage.tsx",
    "modules/admin/ui/UserManagementPage.tsx",
    "modules/csv-ingestion/ui/CSVPage.tsx",
    "modules/monitoring/ui/HealthPage.tsx",
    // Nothing imports these, so they are never shown.
    "modules/admin/ui/AuditPage.tsx",
    "modules/analytics/components/OrgGraph.tsx",
    "modules/billing/ui/BillingPage.tsx",
    "modules/profile/ui/ProfilePage.tsx",
    "modules/team/ui/TeamSettingsPage.tsx",
]);

// `foreground` is the text colour, so text on a panel filled with it (solid, or 40% and up) is hard or impossible to read.
// Variants such as dark: and hover: count too.
const filledWithTextColour = (line: string) =>
    /(?<![\w-])bg-foreground(?:\/(?:[4-9]\d|100|\[0?\.[4-9]\d*\]))?(?![\w/-])/.test(line);
const holdsNoThemeText = (line: string) =>
    /\b(?:fixed|absolute) inset-0\b/.test(line) || // backdrop behind a dialog or menu, which paints its own background
    /\btext-background\b/.test(line) || // inverted button
    /<div [^>]*\/>/.test(line); // empty decoration
const unreadable = (line: string) => filledWithTextColour(line) && !holdsNoThemeText(line);

describe("panel backgrounds", () => {
    it.each(["bg-foreground", "bg-foreground/40", "bg-foreground/[0.6]", "bg-card dark:bg-foreground", "hover:bg-foreground/80"])(
        "catches %s",
        (classes) => expect(unreadable(`<div className="${classes} text-foreground">`)).toBe(true),
    );

    it.each(["bg-foreground/5", "bg-foreground/[0.03]", "border-foreground/10 bg-card"])("allows %s", (classes) =>
        expect(unreadable(`<div className="${classes} text-foreground">`)).toBe(false),
    );

    it("are not filled with the text colour", () => {
        const found = readdirSync(SRC, { recursive: true, encoding: "utf8" })
            .map((file) => file.replaceAll("\\", "/"))
            .filter((file) => file.endsWith(".tsx") && !SKIPPED.has(file))
            .flatMap((file) =>
                readFileSync(path.join(SRC, file), "utf8")
                    .split("\n")
                    .flatMap((line, i) => (unreadable(line) ? [`${file}:${i + 1}`] : [])),
            );
        expect(found).toEqual([]);
    });
});
