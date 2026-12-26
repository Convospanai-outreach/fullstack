import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma } = vi.hoisted(() => ({
    mockPrisma: {
        user: { findUnique: vi.fn() },
        team: { findUnique: vi.fn() },
        connectedMailbox: { count: vi.fn().mockResolvedValue(0) },
        settings: { findUnique: vi.fn().mockResolvedValue(null) },
        edgeNode: { findUnique: vi.fn().mockResolvedValue(null) },
        organizationPolicy: { findUnique: vi.fn().mockResolvedValue(null) },
    },
}));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/auth", () => ({ getCurrentContextFromRequest: vi.fn().mockResolvedValue({ userId: "u1", teamId: "team-1" }) }));
vi.mock("@/lib/permissions", () => ({ TeamRole: { MEMBER: "member" }, checkTeamPermission: vi.fn().mockResolvedValue(true) }));
vi.mock("@/lib/edgeRuntime", () => ({ getEdgeRuntimeAvailability: vi.fn().mockResolvedValue({ configured: false }), getEdgeNodeStatusSnapshot: vi.fn().mockReturnValue({}) }));
vi.mock("@/modules/email-campaigner/service/smtpConfigService", () => ({ getSmtpConfigRedacted: vi.fn().mockResolvedValue(null) }));

import { GET } from "./route";

async function voiceDone(aiConfig: object) {
    mockPrisma.team.findUnique.mockResolvedValue({ id: "team-1", name: "Acme", branding: {}, aiConfig, members: [], leads: [], campaigns: [], knowledgeBases: [], credits: 0 });
    const res = await GET(new Request("http://localhost/setup/status"));
    expect(res.status).toBe(200);
    return (await res.json()).emailVoiceComplete;
}

describe("GET /setup/status, Message Voice step", () => {
    beforeEach(() => {
        mockPrisma.user.findUnique.mockResolvedValue({ id: "u1", emailVerified: new Date(), memberships: [{ role: "owner" }] });
    });

    it("is done once the fields the step shows are saved: there is no signature field to fill in", async () => {
        expect(await voiceDone({ tone: "Professional", greetingStyle: "Hi {firstName},", signOff: "Best regards,", emailSignature: "" })).toBe(true);
    });

    it("is not done before it is saved", async () => {
        expect(await voiceDone({})).toBe(false);
    });
});
