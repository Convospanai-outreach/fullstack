import { describe, expect, it, vi } from "vitest";
import worker from "./index";

const env = {
    LANDING_PAGES: { get: async () => null },
    API_ORIGIN: "https://api.test",
    DEFAULT_HOST: "pages.test",
} as never;

describe("Worker slug handling", () => {
    it("does not pass a slug with odd characters on to the API", async () => {
        const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("ok"));
        const res = await worker.fetch(new Request("https://pages.test/a%2Fb%3Fx/lead", { method: "POST", body: "{}" }), env);
        expect(res.status).toBe(404);
        expect(fetchMock).not.toHaveBeenCalled();
        fetchMock.mockRestore();
    });

    it("does not forward the visitor's cookie or credentials to the API", async () => {
        const fetchMock = vi.spyOn(globalThis, "fetch").mockResolvedValue(new Response("ok"));
        await worker.fetch(new Request("https://pages.test/offer/lead", { method: "POST", body: "{}", headers: { cookie: "a=b", authorization: "Bearer x", "x-keep": "1" } }), env);
        const headers = fetchMock.mock.calls[0]![1]!.headers as Headers;
        expect(headers.get("cookie")).toBeNull();
        expect(headers.get("authorization")).toBeNull();
        expect(headers.get("x-keep")).toBe("1");
        fetchMock.mockRestore();
    });
});
