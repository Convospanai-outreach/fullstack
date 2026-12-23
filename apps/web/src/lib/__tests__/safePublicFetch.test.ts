import http from "node:http";
import type { AddressInfo } from "node:net";
import dns from "node:dns";
import { afterEach, describe, expect, it, vi, type Mock } from "vitest";
import { guardedRequest, isBlockedAddress } from "../safePublicFetch";

// The connection resolves with dns.lookup. A rebinding attack answers the early
// check with a public address and the connection with an internal one.
vi.mock("node:dns", async (importActual) => {
    const actual = await importActual<typeof import("node:dns")>();
    const lookup = vi.fn();
    return { ...actual, lookup, default: { ...actual, lookup } };
});

describe("isBlockedAddress", () => {
    it.each(["127.0.0.1", "10.1.2.3", "169.254.169.254", "::1", "fc00::1", "::ffff:127.0.0.1", "not-an-ip"])("blocks %s", (a) =>
        expect(isBlockedAddress(a)).toBe(true));
    it.each(["8.8.8.8", "2606:4700:4700::1111"])("allows %s", (a) => expect(isBlockedAddress(a)).toBe(false));
});

describe("guardedRequest", () => {
    let server: http.Server | undefined;
    afterEach(() => new Promise<void>((r) => (server ? server.close(() => r()) : r())));

    async function internalServer() {
        const state = { hits: 0, port: 0 };
        server = http.createServer((_req, res) => { state.hits++; res.end("internal-secret"); });
        await new Promise<void>((r) => server!.listen(0, "127.0.0.1", r));
        state.port = (server.address() as AddressInfo).port;
        return state;
    }

    it("refuses a host that resolves to loopback at connect time, without connecting", async () => {
        const internal = await internalServer();
        (dns.lookup as unknown as Mock).mockImplementation((_h: string, _o: unknown, cb: (e: null, r: unknown) => void) =>
            cb(null, [{ address: "127.0.0.1", family: 4 }]));

        await expect(guardedRequest(`http://rebind.example:${internal.port}/`, { method: "POST", body: "{}" }))
            .rejects.toThrow("That address is not a public website");
        expect(internal.hits).toBe(0);
    });

    it("refuses a literal internal address without resolving or connecting", async () => {
        (dns.lookup as unknown as Mock).mockClear();
        const internal = await internalServer();
        await expect(guardedRequest(`http://127.0.0.1:${internal.port}/`)).rejects.toThrow("not a public website");
        await expect(guardedRequest("http://169.254.169.254/latest/meta-data/")).rejects.toThrow("not a public website");
        expect(internal.hits).toBe(0);
        expect(dns.lookup).not.toHaveBeenCalled();
    });

    it("refuses non-http URLs", async () => {
        await expect(guardedRequest("file:///etc/passwd")).rejects.toThrow("Only http and https");
    });
});
