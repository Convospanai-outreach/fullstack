import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SRC = path.resolve(__dirname, "../../src");

const SKIPPED = new Set([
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

// `primary-foreground` is made for the solid primary colour; on a light tint it nearly matches the page.
// Looks at each state (plain, hover:, dark: ...), where a class without its own version falls back to the plain one.
const primaryTextOnTint = (classes: string) => {
    const pick = (pattern: RegExp) => new Map([...classes.matchAll(pattern)].map((m) => [m[1] ?? "", m[2]]));
    const fills = pick(/(?<!\S)(\S+:)?(bg-(?:foreground|primary|background|card|muted|accent|secondary|destructive|success|warning)(?:\/\S+)?)(?!\S)/g);
    const texts = pick(/(?<!\S)(\S+:)?(text-(?:[a-z]+-)?foreground(?:\/\S+)?)(?!\S)/g);
    return [...new Set(["", ...fills.keys(), ...texts.keys()])].some(
        (state) =>
            (fills.get(state) ?? fills.get(""))?.startsWith("bg-foreground/") &&
            (texts.get(state) ?? texts.get("")) === "text-primary-foreground",
    );
};
// Every quoted class list, plus each `${a ? "x" : "y"}` choice joined to the classes around it.
const classLists = (source: string) => [
    ...source.split(/["'`]/),
    ...[...source.matchAll(/className=\{`((?:[^`$]|\$\{[^}]*\})*)`\}/g)].flatMap(([, template = ""]) => {
        const shared = template.replace(/\$\{[^}]*\}/g, " ");
        return [...template.matchAll(/["']([^"']*)["']/g)].map(([, choice]) => `${shared} ${choice}`);
    }),
];
const hasPrimaryTextOnTint = (source: string) => classLists(source).some(primaryTextOnTint);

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

    it.each([
        'className="bg-foreground/10 text-primary-foreground"',
        'className="text-primary-foreground bg-foreground/10"',
        'className="bg-primary text-primary-foreground hover:bg-foreground/10"',
        "className={`${popular ? 'bg-primary' : 'bg-foreground/10'} text-primary-foreground`}",
    ])("catches %s", (source) => expect(hasPrimaryTextOnTint(source)).toBe(true));

    it.each([
        'className="bg-primary text-primary-foreground"',
        'className="bg-foreground/10 text-foreground hover:bg-primary hover:text-primary-foreground"',
        "className={`p-2 ${popular ? 'bg-primary text-primary-foreground' : 'bg-foreground/10 text-foreground'}`}",
    ])("allows %s", (source) => expect(hasPrimaryTextOnTint(source)).toBe(false));

    it("do not put primary-foreground text on a tint", () => {
        const found = readdirSync(SRC, { recursive: true, encoding: "utf8" })
            .filter((file) => file.endsWith(".tsx"))
            .filter((file) => hasPrimaryTextOnTint(readFileSync(path.join(SRC, file), "utf8")));
        expect(found).toEqual([]);
    });
});
