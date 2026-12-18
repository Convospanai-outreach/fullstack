import { beforeEach, describe, expect, it, vi } from "vitest";

const { db } = vi.hoisted(() => ({ db: { campaign: { findUnique: vi.fn() }, teamMember: { findFirst: vi.fn() } } }));

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({ getCurrentContext: vi.fn(async () => ({ userId: "u1", teamId: "team-a" })) }));
vi.mock("@/modules/audit/auditService", () => ({ AuditService: { getResourceActivity: vi.fn(async () => []) } }));

import { GET } from "./route";

describe("GET /api/campaigns/[id]/activity", () => {
    beforeEach(() => db.campaign.findUnique.mockResolvedValue({ teamId: "team-a", ownerId: "u1" }));

    it.each([["active", 200], ["inactive", 403]])("answers a member whose status is %s with %i", async (status, expected) => {
        db.teamMember.findFirst.mockImplementation(async ({ where }: any) =>
            where.status && where.status !== status ? null : { status });
        const res = await GET(new Request("http://localhost/x"), { params: Promise.resolve({ id: "c1" }) });
        expect(res.status).toBe(expected);
    });
});
