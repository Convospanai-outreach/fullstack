import { describe, expect, it } from "vitest";
import { parseLimit, parseOffset } from "./pagination";

describe("parseLimit", () => {
    it("uses the fallback for missing, non-numeric, zero and negative values", () => {
        for (const raw of [null, undefined, "", "abc", "0", "-5", "NaN"]) expect(parseLimit(raw, 10, 100)).toBe(10);
    });
    it("caps large values and keeps sensible ones", () => {
        expect(parseLimit("1000000", 10, 100)).toBe(100);
        expect(parseLimit("25", 10, 100)).toBe(25);
    });
});

describe("parseOffset", () => {
    it("is never negative or NaN", () => {
        for (const raw of [null, "abc", "-1"]) expect(parseOffset(raw)).toBe(0);
        expect(parseOffset("40")).toBe(40);
    });
});
