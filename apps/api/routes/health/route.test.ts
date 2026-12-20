import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ $queryRaw: vi.fn(), serviceHeartbeat: { findUnique: vi.fn() } }));
vi.mock("@/lib/db", () => ({ prisma: db }));

import { GET } from "./route";

const check = async () => {
    const res = await GET(new Request("http://localhost/health?probe=ready"));
    return { code: res.status, body: await res.json() };
};
const seen = (minutesAgo: number) => ({ lastSeenAt: new Date(Date.now() - minutesAgo * 60_000), meta: { emailKeySet: 1 } });

describe("GET /health worker check", () => {
    beforeEach(() => {
        vi.unstubAllEnvs();
        vi.stubEnv("BETA_SKIP_HARDWARE_VERIFY", "true");
        db.$queryRaw.mockResolvedValue([1]);
    });

    it("reports degraded, still 200, when the worker has stopped", async () => {
        db.serviceHeartbeat.findUnique.mockResolvedValue(seen(11));
        const { code, body } = await check();
        expect(code).toBe(200); // the API container's own health check must not fail for another process
        expect(body.status).toBe("degraded");
        expect(body.checks.worker).toBe("stale");
        expect(JSON.stringify(body)).not.toContain("emailKeySet");
    });

    it("stays healthy while the worker is beating", async () => {
        db.serviceHeartbeat.findUnique.mockResolvedValue(seen(1));
        expect((await check()).body).toMatchObject({ status: "healthy", checks: { worker: "active" } });
    });

    it.each([
        ["no worker has ever run", () => db.serviceHeartbeat.findUnique.mockResolvedValue(null)],
        ["the heartbeat cannot be read", () => db.serviceHeartbeat.findUnique.mockRejectedValue(new Error("no table"))],
    ])("stays healthy when %s", async (_case, arrange) => {
        arrange();
        expect((await check()).body).toMatchObject({ status: "healthy", checks: { worker: "unknown" } });
    });

    it.each([
        ["no worker has ever run", () => db.serviceHeartbeat.findUnique.mockResolvedValue(null)],
        ["the heartbeat cannot be read", () => db.serviceHeartbeat.findUnique.mockRejectedValue(new Error("no table"))],
    ])("reports degraded, still 200, in production when %s", async (_case, arrange) => {
        vi.stubEnv("NODE_ENV", "production");
        arrange();
        const { code, body } = await check();
        expect(code).toBe(200);
        expect(body).toMatchObject({ status: "degraded", checks: { worker: "unknown" } });
    });
});
