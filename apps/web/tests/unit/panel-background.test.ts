import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SRC = path.resolve(__dirname, "../../src");

// Nothing imports this, so it is never shown.
const UNUSED = new Set(["modules/analytics/components/OrgGraph.tsx"]);

// `foreground` is the text colour, so text on a panel filled with it (solid, or 40% and up) is hard or impossible to read.
const filledWithTextColour = (line: string) => /(?<![\w:-])bg-foreground(?:\/(?:[4-9]\d|100))?(?![\w/-])/.test(line);
const holdsNoThemeText = (line: string) =>
    /\b(?:fixed|absolute) inset-0\b/.test(line) || // backdrop behind a dialog or menu, which paints its own background
    /\btext-background\b/.test(line) || // inverted button
    /<div [^>]*\/>/.test(line) || // empty decoration
    /\bmin-h-screen\b/.test(line); // whole pages are checked separately

describe("panel backgrounds", () => {
    it("are not filled with the text colour", () => {
        const found = readdirSync(SRC, { recursive: true, encoding: "utf8" })
            .map((file) => file.replaceAll("\\", "/"))
            .filter((file) => file.endsWith(".tsx") && !UNUSED.has(file))
            .flatMap((file) =>
                readFileSync(path.join(SRC, file), "utf8")
                    .split("\n")
                    .flatMap((line, i) => (filledWithTextColour(line) && !holdsNoThemeText(line) ? [`${file}:${i + 1}`] : [])),
            );
        expect(found).toEqual([]);
    });
});
