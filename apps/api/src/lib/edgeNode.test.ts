import dns from "node:dns";
import { EventEmitter } from "node:events";
import http from "node:http";
import https from "node:https";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { findNode } = vi.hoisted(() => ({ findNode: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { edgeNode: { findUnique: findNode } } }));

import { callEdgeNode, createEdgeNodeKey, getTeamEdgeNode, parseEdgeEndpoint } from "./edgeNode";
import { SovereignFirewall } from "./ai/SovereignFirewall";
import { HardwareService } from "@/services/HardwareService";

const nodes: Record<string, any> = {};
const keys: Record<string, string> = {};
const online = async (teamId: string, over: object = {}) => {
    const { apiKey, encrypted } = await createEdgeNodeKey();
    keys[teamId] = apiKey;
    nodes[teamId] = { teamId, status: "ONLINE", attestationStatus: "TRUSTED", publicKey: "pem", lastSeenAt: new Date(), revokedAt: null, ipAddress: `https://${teamId}.example.com`, apiKeyEncrypted: encrypted, ...over };
};
let sent: Array<{ url: string; key: string; body: any }>;
let status = 200;

beforeEach(async () => {
    vi.stubEnv("ENCRYPTION_KEY", "ab".repeat(32));
    // The server-wide node and its key must never be used for a customer's text, even when they are set.
    vi.stubEnv("EDGE_NODE_URI", "https://shared.example.com");
    vi.stubEnv("ON_PREM_AI_ENDPOINT", "https://shared.example.com");
    vi.stubEnv("EDGE_API_KEY", "shared-key");
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
    for (const id of Object.keys(nodes)) delete nodes[id];
    findNode.mockReset().mockImplementation(async ({ where }: any) => nodes[where.teamId] ?? null);
    (SovereignFirewall as any).breakers.clear();
    sent = [];
    status = 200;
    vi.stubGlobal("fetch", vi.fn(async (url: string) => { sent.push({ url: String(url), key: "fetch", body: null }); throw new Error("no network"); }));
    vi.spyOn(https, "request").mockImplementation(((url: string, options: any, cb: any) => {
        const req: any = new EventEmitter();
        req.end = (payload?: string) => {
            const body = payload ? JSON.parse(payload) : undefined;
            sent.push({ url: String(url), key: options.headers["x-api-key"], body });
            const res: any = new EventEmitter();
            res.statusCode = status;
            res.resume = () => {};
            cb(res);
            res.emit("data", Buffer.from(JSON.stringify({ sanitized_text: "masked <NAME_1 confidence='0.9'>", token_map_id: "s", original: "Jane", score: 1, results: [], status: "ONLINE" })));
            res.emit("end");
        };
        return req;
    }) as any);
});
afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

const TEXT = "Jane, jane@acme.com";
const mask = (teamId?: string) => SovereignFirewall.mask(TEXT, "GLOBAL", { alwaysMask: true, ...(teamId ? { teamId } : {}) });

describe("a customer's text goes to their own node or nowhere", () => {
    it("sends each team's text to that team's node, with that node's key", async () => {
        await online("team-a");
        await online("team-b");
        expect(keys["team-a"]).not.toBe(keys["team-b"]);

        await mask("team-a");
        expect(sent.length).toBeGreaterThan(0);
        for (const call of sent) {
            expect(call.url).toMatch(/^https:\/\/team-a\.example\.com\//);
            expect(call.key).toBe(keys["team-a"]);
            expect(call.body.tenant_id).toBe("team-a");
        }
    });

    it("a team with no node is masked here, and nothing is called, whatever the server-wide node is set to", async () => {
        await online("team-a");
        const { safeContext } = await mask("team-b");
        expect(safeContext).not.toContain("jane@acme.com");
        expect((await mask()).safeContext).not.toContain("jane@acme.com");
        expect(sent).toEqual([]);
    });

    it.each([
        ["offline", { lastSeenAt: new Date(Date.now() - 600_000) }],
        ["not attested", { attestationStatus: "PENDING" }],
        ["without a key", { apiKeyEncrypted: null }],
        ["without an address", { ipAddress: null }],
        ["on a private address", { ipAddress: "https://10.0.0.5" }],
        ["on plain http", { ipAddress: "http://team-a.example.com" }],
    ])("a node that is %s: the text is not sent anywhere", async (_name, over) => {
        await online("team-a", over);
        await expect(mask("team-a")).rejects.toThrow(/PII/);
        await expect(HardwareService.sanitize(TEXT, "team-a")).rejects.toThrow();
        await expect(SovereignFirewall.critique(TEXT, "team-a")).rejects.toThrow();
        expect(sent).toEqual([]);
    });

    it("fails closed when the node cannot be looked up", async () => {
        findNode.mockRejectedValue(new Error("db down"));
        await expect(mask("team-a")).rejects.toThrow(/PII/);
        expect(sent).toEqual([]);
    });

    it("a revoked node is no node", async () => {
        await online("team-a", { revokedAt: new Date() });
        expect(await getTeamEdgeNode("team-a")).toBeNull();
        expect((await mask("team-a")).safeContext).not.toContain("jane@acme.com");
        expect(sent).toEqual([]);
    });

    it("one team's failing node does not stop another's", async () => {
        await online("team-a");
        await online("team-b");
        status = 500;
        for (let i = 0; i < 4; i++) await mask("team-a").catch(() => {});
        expect(sent).toHaveLength(3); // the fourth is stopped by team-a's own breaker
        status = 200;
        await expect(mask("team-a")).rejects.toThrow(/PII/);
        expect((await mask("team-b")).safeContext).toContain("masked");
    });

    it.each([
        ["sanitize", (t: string) => HardwareService.sanitize(TEXT, t)],
        ["critique", (t: string) => HardwareService.critique(TEXT, "", t)],
        ["search", (t: string) => HardwareService.search(TEXT, t)],
        ["reIdentify", (t: string) => HardwareService.reIdentify("tok", "p", t)],
        ["execute", (t: string) => HardwareService.execute("a", {}, t)],
        ["saveWorkflow", (t: string) => HardwareService.saveWorkflow({ name: "w", steps: [], teamId: t }, t)],
        ["getWorkflows", (t: string) => HardwareService.getWorkflows(t)],
        ["getActivity", (t: string) => HardwareService.getActivity(5, t)],
        ["getStatus", (t: string) => HardwareService.getStatus(t)],
        ["setComplianceMode", (t: string) => HardwareService.setComplianceMode("EU", t)],
    ])("HardwareService.%s never falls back to the server-wide node", async (_name, call) => {
        await call("team-b").catch(() => {});
        expect(sent).toEqual([]);
        await online("team-a");
        await call("team-a");
        expect(sent.map((c) => [new URL(c.url).host, c.key])).toEqual([["team-a.example.com", keys["team-a"]]]);
    });
});

describe("addresses", () => {
    it.each(["http://edge.example.com", "https://localhost:8000", "https://127.0.0.1", "https://10.0.0.5:8000", "https://192.168.1.50", "https://169.254.169.254", "https://[::1]", "https://[::ffff:127.0.0.1]", "https://[fd00::1]", "https://2130706433", "https://u:p@edge.example.com", "ftp://edge.example.com", "edge"])(
        "refuses %s", (address) => { expect(() => parseEdgeEndpoint(address)).toThrow(); });

    it("accepts a public https address", () => {
        expect(parseEdgeEndpoint("https://edge.example.com:8443/node/")).toBe("https://edge.example.com:8443/node");
    });

    it("uses HTTP only for the explicitly configured LAN test node", async () => {
        vi.stubEnv("EDGE_LOCAL_TEST_URL", "http://10.11.1.15:8000");
        vi.stubEnv("NODE_ENV", "test");
        expect(parseEdgeEndpoint("http://10.11.1.15:8000/")).toBe("http://10.11.1.15:8000");
        expect(() => parseEdgeEndpoint("http://10.11.1.16:8000")).toThrow();
        expect(() => parseEdgeEndpoint("http://169.254.169.254:8000")).toThrow();
        const request = vi.spyOn(http, "request").mockImplementation(((url: string, options: any, cb: any) => {
            expect(options.lookup).toBeUndefined();
            const req: any = new EventEmitter();
            req.end = () => {
                const res: any = new EventEmitter();
                res.statusCode = 200;
                cb(res);
                res.emit("data", Buffer.from('{"status":"ONLINE"}'));
                res.emit("end");
            };
            return req;
        }) as any);
        expect(await callEdgeNode({ baseUrl: "http://10.11.1.15:8000", apiKey: "test-key" }, "/health", { timeoutMs: 1000 })).toEqual({ status: "ONLINE" });
        expect(request.mock.calls[0]![0]).toBe("http://10.11.1.15:8000/health");
        expect((request.mock.calls[0]![1] as any).headers["x-api-key"]).toBe("test-key");
        vi.stubEnv("NODE_ENV", "production");
        expect(() => parseEdgeEndpoint("http://10.11.1.15:8000")).toThrow();
    });

    it("refuses a public name that points inside our network, as it connects", async () => {
        vi.mocked(https.request).mockRestore();
        vi.spyOn(dns, "lookup").mockImplementation(((_h: string, _o: any, cb: any) => cb(null, [{ address: "10.0.0.5", family: 4 }])) as any);
        await expect(callEdgeNode({ baseUrl: "https://rebind.example.com", apiKey: "k" }, "/health", { timeoutMs: 3000 })).rejects.toThrow("not a public website");
    });

    it("does not follow a redirect", async () => {
        status = 302;
        await expect(callEdgeNode({ baseUrl: "https://edge.example.com", apiKey: "k" }, "/health", { timeoutMs: 100 })).rejects.toThrow("HTTP 302");
        expect(sent).toHaveLength(1);
    });
});

describe("shared hardware signature", () => {
    it.each([
        ["matching", "expected", false],
        ["mismatched", "different", true],
    ])("checks a %s hardware ID", async (_name, hardwareId, rejects) => {
        vi.stubEnv("HARDWARE_SIGNATURE", "expected");
        vi.stubGlobal("fetch", vi.fn(async () => ({ ok: true, json: async () => ({ status: "ONLINE", hardware_id: hardwareId }) })));
        const check = HardwareService.verifyHardwareIdentity();
        if (rejects) await expect(check).rejects.toThrow("Signature Mismatch");
        else await expect(check).resolves.toBeUndefined();
    });
});
