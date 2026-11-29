import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma, mockAuth } = vi.hoisted(() => ({
    mockPrisma: {
        user: { findUnique: vi.fn(), update: vi.fn() },
        teamMember: { findMany: vi.fn() },
        team: { update: vi.fn() },
        $transaction: vi.fn(),
    },
    mockAuth: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/auth", () => ({ auth: mockAuth }));

import { POST } from "./route";
import { TERMS_VERSION } from "@/lib/passwordAuth";

const profile = { firstName: "New", lastName: "User", phone: "+14155550123", company: "Acme", consent: true };

function complete(body: unknown = profile) {
    return POST(new Request("http://localhost/api/profile/complete", { method: "POST", body: JSON.stringify(body) }));
}

describe("POST /api/profile/complete - signup consent", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockAuth.mockResolvedValue({ user: { id: "user-1" } });
        mockPrisma.user.findUnique.mockResolvedValue({ name: "New User" });
        mockPrisma.teamMember.findMany.mockResolvedValue([]);
        mockPrisma.user.update.mockResolvedValue({});
    });

    it.each([
        ["missing", (({ consent: _c, ...rest }) => rest)(profile)],
        ["false", { ...profile, consent: false }],
    ])("does not complete the profile when consent is %s", async (_label, body) => {
        const res = await complete(body);

        expect(res.status).toBe(400);
        expect(mockPrisma.user.update).not.toHaveBeenCalled();
    });

    it("marks the profile complete with the consent time and version", async () => {
        const res = await complete();

        expect(res.status).toBe(200);
        const data = mockPrisma.user.update.mock.calls[0]![0].data;
        expect(data.profileCompletedAt).toBeInstanceOf(Date);
        expect(data.acceptedTermsAt).toBeInstanceOf(Date);
        expect(data.termsVersion).toBe(TERMS_VERSION);
        expect(data).not.toHaveProperty("consent");
    });
});
