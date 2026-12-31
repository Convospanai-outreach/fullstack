import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { compile } from "tailwindcss";
import { describe, expect, it } from "vitest";

const REPO = path.resolve(__dirname, "../../../..");
const SRC = path.join(REPO, "apps/web/src");
const tokens = readFileSync(path.join(REPO, "packages/ui/tokens.css"), "utf8");
const [light = "", dark = ""] = tokens.split(".dark {");

type Rgb = [number, number, number];

const token = (theme: string, name: string): Rgb => {
    const [, h, s, l] = theme.match(new RegExp(`--${name}:\\s*([\\d.]+) ([\\d.]+)% ([\\d.]+)%;`))?.map(Number) ?? [];
    if (h === undefined || s === undefined || l === undefined) throw new Error(`No --${name} colour`);
    const chroma = (s / 100) * Math.min(l / 100, 1 - l / 100);
    const channel = (n: number) => {
        const k = (n + h / 30) % 12;
        return l / 100 - chroma * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    };
    return [channel(0), channel(8), channel(4)];
};
const tint = (colour: Rgb, alpha: number, base: Rgb) => colour.map((v, i) => v * alpha + base[i]! * (1 - alpha)) as Rgb;
const luminance = (colour: Rgb) => {
    const [r, g, b] = colour.map((v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)) as Rgb;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};
const contrast = (a: Rgb, b: Rgb) => {
    const [x, y] = [luminance(a), luminance(b)];
    return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05);
};

// WCAG AA: 4.5 for text, 3 for focus rings.
describe.each([["light", light], ["dark", dark]])("%s theme contrast", (_name, theme) => {
    it.each(["background", "card", "muted"])("warning text and the focus ring show up on %s", (surface) => {
        expect(contrast(token(theme, "warning-text"), token(theme, surface))).toBeGreaterThanOrEqual(4.5);
        expect(contrast(token(theme, "ring"), token(theme, surface))).toBeGreaterThanOrEqual(3);
    });

    it.each(["background", "card"])("warning text is readable on its own tint over %s", (surface) => {
        const [text, fill] = [token(theme, "warning-text"), token(theme, "warning")];
        for (const alpha of [0.1, 0.2]) {
            expect(contrast(text, tint(fill, alpha, token(theme, surface)))).toBeGreaterThanOrEqual(4.5);
        }
    });

    it("text on a solid warning button is readable", () => {
        expect(contrast(token(theme, "warning-foreground"), token(theme, "warning"))).toBeGreaterThanOrEqual(4.5);
    });
});

describe("text classes", () => {
    it("text-warning uses the text colour and bg-warning keeps the fill", async () => {
        const css = (await compile(`${tokens}\n@tailwind utilities;`)).build(["text-warning", "bg-warning"]);
        expect(css).toMatch(/\.text-warning \{\s*color: var\(--text-color-warning\);/);
        expect(css).toMatch(/--text-color-warning: hsl\(var\(--warning-text\)\);/);
        expect(css).toMatch(/\.bg-warning \{\s*background-color: var\(--color-warning\);/);
    });

    const files = readdirSync(SRC, { recursive: true, encoding: "utf8" })
        .map((file) => file.replaceAll("\\", "/"))
        .filter((file) => file.endsWith(".tsx"))
        // Nothing imports this, so it is never shown.
        .filter((file) => file !== "modules/analytics/components/OrgGraph.tsx");

    // Half-strength text is under 4.5 in the light theme. Use text-muted-foreground.
    it("do not fade foreground text to 50% or less", () => {
        const faded = /(?<![\w-])text-foreground\/(?:[1-4]?\d|50)(?!\d)/;
        expect(files.filter((file) => faded.test(readFileSync(path.join(SRC, file), "utf8")))).toEqual([]);
    });

    // The tints checked above stop at 20%; warning text is under 4.5 on anything stronger.
    it("do not use a warning tint of 30% to 50%", () => {
        expect(files.filter((file) => /bg-warning\/[345]\d/.test(readFileSync(path.join(SRC, file), "utf8")))).toEqual([]);
    });

    it.each(["web", "site"])("the %s skip link uses the text colour made for its background", (app) => {
        const layout = readFileSync(path.join(REPO, `apps/${app}/src/app/layout.tsx`), "utf8");
        const link = layout.match(/href="#main-content"\s+className="([^"]*)"/)?.[1]?.split(" ");
        expect(link).toEqual(expect.arrayContaining(["focus:bg-primary", "focus:text-primary-foreground"]));
    });
});
