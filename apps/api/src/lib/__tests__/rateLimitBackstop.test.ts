import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Fastify from "fastify";
import rateLimit from "@fastify/rate-limit";
import { RATE_LIMIT_BACKSTOP } from "@/lib/rateLimitBackstop";

const redisState = vi.hoisted(() => ({ client: null as any }));

vi.mock("@/lib/redis", () => ({
    getRedisClient: vi.fn(async () => redisState.client),
    safeDel: vi.fn(),
}));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

// Implements rateLimit.ts's RATE_LIMIT_SCRIPT in memory, one eval at a time as in Redis.
function fakeRedis() {
    const store = new Map<string, { value: number; expiresAt: number }>();
    return {
        status: "ready",
        eval: vi.fn(async (_script: string, _keys: number, key: string, windowMs: string) => {
            const entry = store.get(key);
            const live = entry && Date.now() < entry.expiresAt ? entry : undefined;
            const next = { value: (live?.value ?? 0) + 1, expiresAt: live?.expiresAt ?? Date.now() + Number(windowMs) };
            store.set(key, next);
            return [next.value, next.expiresAt - Date.now()];
        }),
    };
}

// Stand-in for server.ts's verifiedUserId: a request "is verified" as whatever
// this header says. The keying logic under test only sees the resolver's result.
const TEST_USER_HEADER = "x-test-verified-user";

// One api process: fresh modules, so its in-memory counters are its own, while the
// mocked Redis client is shared by every process a test starts.
async function startProcess() {
    vi.resetModules();
    const { rateLimitBackstopOptions } = await import("@/lib/rateLimitBackstop");
    const app = Fastify();
    await app.register(
        rateLimit,
        rateLimitBackstopOptions(async (request) => {
            const user = request.headers[TEST_USER_HEADER];
            return typeof user === "string" ? user : undefined;
        }),
    );
    app.route({ method: "GET", url: "/probe", handler: async () => ({ ok: true }) });
    app.route({ method: "GET", url: "/own-limit", config: { rateLimit: { max: 2 } }, handler: async () => ({ ok: true }) });
    return app;
}

type App = Awaited<ReturnType<typeof startProcess>>;

function probe(app: App, opts: { user?: string; ip?: string; url?: string } = {}) {
    return app.inject({
        method: "GET",
        url: opts.url ?? "/probe",
        remoteAddress: opts.ip ?? "203.0.113.10",
        headers: opts.user ? { [TEST_USER_HEADER]: opts.user } : {},
    });
}

async function spend(app: App, opts: { user?: string; ip?: string }) {
    for (let i = 0; i < RATE_LIMIT_BACKSTOP.max; i++) {
        const res = await probe(app, opts);
        expect(res.statusCode).toBe(200);
    }
}

describe("rate-limit backstop", () => {
    beforeEach(() => {
        // vitest runs with NODE_ENV=test, which (like nextAdapter's tiers) turns the backstop off.
        vi.stubEnv("NODE_ENV", "production");
        vi.stubEnv("DISABLE_RATE_LIMIT", "");
        redisState.client = null;
    });

    afterEach(() => {
        vi.unstubAllEnvs();
    });

    it("gives each verified user their own bucket, even from one shared IP", async () => {
        const app = await startProcess();
        await spend(app, { user: "user-a" });

        const limited = await probe(app, { user: "user-a" });
        expect(limited.statusCode).toBe(429);
        expect(Number(limited.headers["retry-after"])).toBeGreaterThan(0);

        // Same IP (Render's egress, say), different verified user: unaffected.
        expect((await probe(app, { user: "user-b" })).statusCode).toBe(200);
    });

    it("keys requests with no verified user on the IP", async () => {
        const app = await startProcess();
        await spend(app, {});

        expect((await probe(app, {})).statusCode).toBe(429);
        expect((await probe(app, { ip: "198.51.100.7" })).statusCode).toBe(200);
    });

    it("does not let an unverified flood from a user's IP exhaust that user's bucket", async () => {
        const app = await startProcess();
        await spend(app, {});

        expect((await probe(app, {})).statusCode).toBe(429);
        expect((await probe(app, { user: "user-a" })).statusCode).toBe(200);
    });

    it("is off when DISABLE_RATE_LIMIT=true, like the per-route tiers", async () => {
        vi.stubEnv("DISABLE_RATE_LIMIT", "true");
        const app = await startProcess();
        await spend(app, { user: "user-a" });

        expect((await probe(app, { user: "user-a" })).statusCode).toBe(200);
    });

    it("shares a key's budget across api processes while Redis is up (roadmap 3.1 / I-07)", async () => {
        redisState.client = fakeRedis();
        const first = await startProcess();
        const second = await startProcess();
        await spend(first, { user: "user-a" });

        expect((await probe(second, { user: "user-a" })).statusCode).toBe(429);
        expect((await probe(second, { user: "user-b" })).statusCode).toBe(200);
    });

    it("counts in each process alone while Redis is down", async () => {
        const first = await startProcess();
        const second = await startProcess();
        await spend(first, { user: "user-a" });

        expect((await probe(first, { user: "user-a" })).statusCode).toBe(429);
        expect((await probe(second, { user: "user-a" })).statusCode).toBe(200);
    });

    it("falls back to the process's own count when Redis errors, instead of failing requests", async () => {
        redisState.client = { status: "ready", eval: vi.fn().mockRejectedValue(new Error("READONLY")) };
        const app = await startProcess();
        await spend(app, { user: "user-a" });

        expect((await probe(app, { user: "user-a" })).statusCode).toBe(429);
    });

    it("keeps a route's own limit in its own counters, shared across processes too", async () => {
        redisState.client = fakeRedis();
        const first = await startProcess();
        const second = await startProcess();

        expect((await probe(first, { user: "user-a", url: "/own-limit" })).statusCode).toBe(200);
        expect((await probe(second, { user: "user-a", url: "/own-limit" })).statusCode).toBe(200);
        expect((await probe(first, { user: "user-a", url: "/own-limit" })).statusCode).toBe(429);

        // Those requests did not count against the same key's global budget.
        await spend(second, { user: "user-a" });
    });
});
