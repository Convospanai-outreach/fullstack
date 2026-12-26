import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SRC = path.resolve(__dirname, "../../src");

// Tailwind applies group-hover only where the device can hover, so a control that starts at a plain
// opacity-0 never appears on a touch screen. Start it at [@media(hover:hover)]:opacity-0 instead.
const hiddenOnTouch = (classes: string) => /(?<![\w:\]-])opacity-0\b/.test(classes) && /group-hover:opacity-100/.test(classes);

// Each line, plus each className in one piece because it can run over several lines.
const hasHiddenControl = (source: string) =>
    [...source.split("\n"), ...(source.match(/className=(?:"[^"]*"|\{`[^`]*`\})/g) ?? [])].some(hiddenOnTouch);

describe("controls shown on hover", () => {
    it("are caught when the class list runs over several lines", () => {
        expect(hasHiddenControl('<button className={`p-1 opacity-0\n  group-hover:opacity-100`}>')).toBe(true);
        expect(hasHiddenControl('<button className="[@media(hover:hover)]:opacity-0\n  group-hover:opacity-100">')).toBe(false);
    });

    it("are visible on touch screens", () => {
        const found = readdirSync(SRC, { recursive: true, encoding: "utf8" })
            .filter((file) => file.endsWith(".tsx"))
            .filter((file) => hasHiddenControl(readFileSync(path.join(SRC, file), "utf8")));
        expect(found).toEqual([]);
    });
});
