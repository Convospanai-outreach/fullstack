import { describe, expect, it, vi } from "vitest";
import { POST } from "../../src/app/api/help/assistant/route";

const call = (body: unknown) =>
    POST(Object.assign(new Request("http://localhost/api/help/assistant", { method: "POST", body: JSON.stringify(body) }), { nextUrl: new URL("http://localhost") }) as any);

describe("help assistant route", () => {
    it("rejects empty, non-string and oversized queries before calling the model", async () => {
        const fetchSpy = vi.spyOn(globalThis, "fetch");
        expect((await call({})).status).toBe(400);
        expect((await call({ query: 42 })).status).toBe(400);
        expect((await call({ query: "x".repeat(501) })).status).toBe(400);
        expect(fetchSpy).not.toHaveBeenCalled();
        fetchSpy.mockRestore();
    });
});
