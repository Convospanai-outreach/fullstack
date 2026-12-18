import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetToken } = vi.hoisted(() => ({ mockGetToken: vi.fn() }));
vi.mock("next-auth/jwt", () => ({ getToken: mockGetToken }));

import { POST } from "@/app/api/proxy/[...path]/route";

const call = async (parts: string[]) => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(null, { status: 200 }));
    global.fetch = fetchMock as any;
    const req = { url: "http://localhost:3000/api/proxy/x", method: "POST", headers: new Headers(), nextUrl: new URL("http://localhost:3000/api/proxy/x"), arrayBuffer: async () => new ArrayBuffer(0) } as any;
    const response = await POST(req, { params: Promise.resolve({ path: parts }) });
    return { status: response.status, forwarded: fetchMock.mock.calls.length };
};

describe("proxy: paths only the web server may call", () => {
    beforeEach(() => {
        process.env["NEXTAUTH_SECRET"] = "test-nextauth-secret";
        mockGetToken.mockResolvedValue({ sub: "user-1", email: "u@example.com" });
    });

    it.each([
        ["email", "verification-token"],
        ["email", "%76erification-token"],
        ["email", "%2576erification-token"],
        ["%65mail", "verify-token"],
        ["email", "%2e", "send-verification"],
        ["email", "x", "..", "verification-token"],
        ["x", "%2e%2e", "email", "verification-token"],
        ["email", "", "verification-token"],
        ["", "email", "verification-token"],
        ["email%2Fverification-token"],
        ["email\\verification-token"],
        ["email", "Verification-Token"],
        ["email", "verification-token", ""],
    ])("is not forwarded: %s %s %s %s", async (...parts) => {
        expect(await call(parts)).toEqual({ status: 404, forwarded: 0 });
    });

    // Each decoding pass reads the whole path, so the number of passes has to be bounded.
    it("is not forwarded when encoded many times over", async () => {
        expect(await call(["leads", `%${"25".repeat(5000)}41`])).toEqual({ status: 404, forwarded: 0 });
    });

    it("sends nothing to another host", async () => {
        expect((await call(["", "other.example", "x"])).forwarded).toBe(0);
    });

    it.each([["email", "send"], ["email", "verification-tokens-report"], ["leads", "100%25"]])("still forwards %s/%s", async (...parts) => {
        expect((await call(parts)).forwarded).toBe(1);
    });
});
