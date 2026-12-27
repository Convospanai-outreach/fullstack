import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

describe("frameFetch", () => {
    const fetchMock = vi.fn();
    let frameFetch: typeof import("@/lib/api/frameFetch").frameFetch;
    const urls = () => fetchMock.mock.calls.map(([url]) => url);
    const read = async (url: string) => { const res = await frameFetch(url); return [res.status, await res.json()]; };

    beforeEach(async () => {
        vi.resetModules();
        vi.useFakeTimers();
        fetchMock.mockReset();
        fetchMock.mockImplementation(async (url: string) => {
            if (url === "/api/frame") return json(200, { approvals: { status: 200, body: { requests: [1] } }, "site-banner": { status: 200, body: { banner: null } } });
            if (url === "/api/proxy/frame") return json(200, { "user/teams": { status: 200, body: { teams: ["a"] } }, "inbox/counts": { status: 409, body: { error: "Choose a workspace" } } });
            return json(200, { direct: url });
        });
        vi.stubGlobal("fetch", fetchMock);
        ({ frameFetch } = await import("@/lib/api/frameFetch"));
    });
    afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

    it("answers what the page frame asks for from one request to each server", async () => {
        const answers = await Promise.all(["/api/approvals", "/api/site-banner", "/api/proxy/user/teams", "/api/proxy/inbox/counts"].map(read));
        expect(answers).toEqual([[200, { requests: [1] }], [200, { banner: null }], [200, { teams: ["a"] }], [409, { error: "Choose a workspace" }]]);
        expect(urls()).toEqual(["/api/frame", "/api/proxy/frame"]);
    });

    it("asks again for itself after the first answer, so a refresh is never an old one", async () => {
        await read("/api/approvals");
        expect(await read("/api/approvals")).toEqual([200, { direct: "/api/approvals" }]);
    });

    it("does not use an answer from long ago for something first shown later", async () => {
        await read("/api/approvals");
        vi.advanceTimersByTime(60_000);
        expect(await read("/api/site-banner")).toEqual([200, { direct: "/api/site-banner" }]);
    });

    it.each([
        ["is missing", async () => json(404, { error: "Not found" })],
        ["cannot be reached", async () => { throw new Error("offline"); }],
    ])("sends the normal request when the shared answer %s", async (_, frame) => {
        fetchMock.mockImplementationOnce(frame);
        expect(await read("/api/proxy/user/teams")).toEqual([200, { direct: "/api/proxy/user/teams" }]);
    });

    it("sends the normal request for an address the shared answer does not have", async () => {
        expect(await read("/api/proxy/other")).toEqual([200, { direct: "/api/proxy/other" }]);
    });
});
