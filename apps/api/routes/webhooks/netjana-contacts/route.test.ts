import { createHmac } from "crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const importContacts = vi.hoisted(() => vi.fn());
vi.mock("@/lib/apiAuth", () => ({ authorizeApiKey: vi.fn().mockResolvedValue({ ok: true, context: { teamId: "team-a" } }) }));
vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/modules/netjana-data/netjanaData", async (original) => ({
    ...(await original<typeof import("@/modules/netjana-data/netjanaData")>()),
    importNetjanaContacts: importContacts,
}));
vi.mock("@/modules/intel/service/netjanaIntelService", () => ({ verifyNetjanaSignature: () => true }));

import { POST } from "./route";

const delivery = (nonce: string) => {
    const body = JSON.stringify({ contacts: [] });
    return new NextRequest("http://api.test/webhooks/netjana-contacts", {
        method: "POST",
        body,
        headers: {
            "x-netjana-timestamp": new Date().toISOString(),
            "x-netjana-nonce": nonce,
            "x-netjana-signature": createHmac("sha256", "s").update(body).digest("hex"),
        },
    });
};

beforeEach(() => {
    importContacts.mockReset().mockResolvedValue({ created: 0 });
    vi.stubEnv("NETJANA_HMAC_SECRET", "s");
    vi.stubEnv("NETJANA_DATA_TEAM_IDS", "team-a");
});
afterEach(() => vi.unstubAllEnvs());

describe("netjana contacts webhook", () => {
    it("refuses a workspace that is not on the NetJana list", async () => {
        vi.stubEnv("NETJANA_DATA_TEAM_IDS", "other");
        expect((await POST(delivery("n1"))).status).toBe(403);
        expect(importContacts).not.toHaveBeenCalled();
    });

    it("takes a delivery once", async () => {
        expect((await POST(delivery("n2"))).status).toBe(200);
        expect((await POST(delivery("n2"))).status).toBe(409);
        expect(importContacts).toHaveBeenCalledTimes(1);
    });

    it("accepts the same delivery again if the import failed", async () => {
        importContacts.mockRejectedValueOnce(new Error("db"));
        expect((await POST(delivery("n3"))).status).toBe(500);
        expect((await POST(delivery("n3"))).status).toBe(200);
    });
});
