import { describe, expect, it } from "vitest";
import { goToNetjana } from "./NetjanaIcpHint";

describe("goToNetjana", () => {
    it("goes on when there are matches, or the count has not arrived yet", () => {
        expect(goToNetjana({ data: { total: 3 }, isLoading: false })).toBe(true);
        expect(goToNetjana({ data: undefined, isLoading: true })).toBe(true);
    });

    it("stays when there is no one to add, or NetJana is not in play", () => {
        expect(goToNetjana({ data: { total: 0 }, isLoading: false })).toBe(false);
        expect(goToNetjana({ data: undefined, isLoading: false })).toBe(false);
    });
});
