import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const SRC = path.resolve(__dirname, "../../src");

// Tailwind applies group-hover only where the device can hover, so a control that starts at a plain
// opacity-0 never appears on a touch screen. Start it at [@media(hover:hover)]:opacity-0 instead.
const hiddenOnTouch = (line: string) => /(?<![\w:\]-])opacity-0\b/.test(line) && /group-hover:opacity-100/.test(line);

describe("controls shown on hover", () => {
    it("are visible on touch screens", () => {
        const found = readdirSync(SRC, { recursive: true, encoding: "utf8" })
            .filter((file) => file.endsWith(".tsx"))
            .flatMap((file) =>
                readFileSync(path.join(SRC, file), "utf8")
                    .split("\n")
                    .flatMap((line, i) => (hiddenOnTouch(line) ? [`${file.replaceAll("\\", "/")}:${i + 1}`] : [])),
            );
        expect(found).toEqual([]);
    });
});
