import { readFileSync } from "node:fs";
import path from "node:path";
import { compile } from "tailwindcss";
import { describe, expect, it } from "vitest";

const globals = readFileSync(path.resolve(__dirname, "../../src/app/globals.css"), "utf8");

describe("dark: classes", () => {
    // next-themes switches themes with a .dark class. Tailwind's own default is the computer's setting.
    it("follow the theme picked in the app, not the computer's setting", async () => {
        const variants = globals.match(/^@custom-variant .*;$/gm)?.join("\n") ?? "";
        const css = (await compile(`${variants}\n@tailwind utilities;`)).build(["dark:hidden"]);
        expect(css).toContain(":where(.dark, .dark *)");
        expect(css).toContain("display: none");
        expect(css).not.toContain("prefers-color-scheme");
    });
});
