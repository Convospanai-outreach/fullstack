import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

// scripts/report-pii-in-activity.ts counts Activity rows whose meta holds an email address.
// Reads the Postgres pattern from the script and runs it as a JavaScript RegExp.
const script = readFileSync(path.resolve(__dirname, "../../../../../scripts/report-pii-in-activity.ts"), "utf8");
const pattern = new RegExp(
    script.match(/~\* '(.+)'\r?\n/)![1]!
        .replace(/\\\\/g, "\\") // the template string's escaped backslash
        .replaceAll("[:space:]", "\\s")
        .replaceAll("[:alpha:]", "\\p{L}"),
    "iu",
);
const meta = (value: string) => JSON.stringify({ email: value });

describe("activity PII report pattern", () => {
    it.each(["ada@example.com", "a.b+c@mail.example.co.uk", "o'neil@example.com", "用户@example.com", "josé@exemple.fr", "ada@bücher.de"])(
        "counts %s",
        (address) => expect(pattern.test(meta(address))).toBe(true),
    );

    it.each(["Follow up @ 5pm", "@handle", "user@localhost", "lodash@4.17.21", "no address here"])(
        "ignores %s",
        (text) => expect(pattern.test(meta(text))).toBe(false),
    );
});
