import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma, mockGetCurrentContext, mockCheck } = vi.hoisted(() => ({
    mockPrisma: { customDomain: { findFirst: vi.fn() } },
    mockGetCurrentContext: vi.fn(),
    mockCheck: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/auth", () => ({ getCurrentContext: mockGetCurrentContext }));
vi.mock("@/modules/branding/domainDnsCheck", () => ({ checkDomainDns: mockCheck }));

import { GET } from "./route";

const req = (q: string) => new Request(`http://localhost/api/settings/branding/domains/check${q}`) as any;

describe("GET /api/settings/branding/domains/check", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGetCurrentContext.mockResolvedValue({ userId: "u1", teamId: "team-1" });
    });

    it("needs a signed-in team", async () => {
        mockGetCurrentContext.mockResolvedValue({ userId: null, teamId: null });
        expect((await GET(req("?id=cd-1"))).status).toBe(401);
    });

    it("only looks up a domain that belongs to the team", async () => {
        mockPrisma.customDomain.findFirst.mockResolvedValue(null);
        expect((await GET(req("?id=cd-9"))).status).toBe(404);
        expect(mockPrisma.customDomain.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "cd-9", teamId: "team-1" } }));
        expect(mockCheck).not.toHaveBeenCalled();
    });

    it("returns the DNS state", async () => {
        mockPrisma.customDomain.findFirst.mockResolvedValue({ domain: "go.example.com", status: "pending" });
        mockCheck.mockResolvedValue({ state: "missing", found: [] });
        const res = await GET(req("?id=cd-1"));
        const json = await res.json();
        expect(res.status).toBe(200);
        expect(json).toMatchObject({ ok: true, status: "pending", state: "missing" });
        expect(mockCheck.mock.calls[0][0]).toBe("go.example.com");
    });
});
