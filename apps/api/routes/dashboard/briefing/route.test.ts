import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma, generate } = vi.hoisted(() => ({
    generate: vi.fn(),
    mockPrisma: {
        campaign: { count: vi.fn(), findFirst: vi.fn() },
        approvalRequest: { count: vi.fn() },
        systemEvent: { count: vi.fn() },
    },
}));

vi.mock("@/lib/auth", () => ({ getCurrentContext: vi.fn(async () => ({ userId: "user-1", teamId: "team-1" })) }));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/ai/ModelGateway", () => ({ modelGateway: { generate } }));

import { GET } from "./route";

const events = (sent: number, replies: number) =>
    mockPrisma.systemEvent.count.mockImplementation(async ({ where }: any) => (where.name === "EMAIL_SENT" ? sent : replies));

describe("GET /dashboard/briefing - no invented numbers", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockPrisma.campaign.count.mockResolvedValue(1);
        mockPrisma.approvalRequest.count.mockResolvedValue(0);
        mockPrisma.campaign.findFirst.mockResolvedValue(null);
        generate.mockResolvedValue("");
    });

    it("gives no engagement rate when nothing has been sent, rather than assuming 100 emails", async () => {
        events(0, 3);

        const body = await (await GET()).json();

        expect(body.engagementRate).toBeNull();
        expect(body).not.toHaveProperty("improvement");
        expect(body.narrative).toContain("not enough data");
        expect(body.narrative).not.toMatch(/%|null|NaN|Infinity/);
        expect(generate.mock.calls[0]![0].prompt).toContain("Current Engagement Rate: not enough data");
    });

    it("works the rate out from what was really sent", async () => {
        events(8, 2);

        const body = await (await GET()).json();

        expect(body.engagementRate).toBe(25);
        expect(body.narrative).toContain("25% engagement rate");
    });
});
