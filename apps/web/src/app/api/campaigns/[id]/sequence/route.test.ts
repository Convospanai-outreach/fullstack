import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetCurrentContext, mockPrisma, mockCheckTeamPermission, mockIsEnabled } = vi.hoisted(() => ({
    mockGetCurrentContext: vi.fn(),
    mockPrisma: {
        campaign: { findFirst: vi.fn() },
        campaignSequence: { findFirst: vi.fn(), update: vi.fn() },
        connectedMailbox: { count: vi.fn() },
        sequenceStep: { findMany: vi.fn(), create: vi.fn() },
        $transaction: vi.fn(),
        agentMemory: { findFirst: vi.fn() },
        playbookRun: { findFirst: vi.fn() },
        product: { findFirst: vi.fn() },
        landingPage: { findFirst: vi.fn() },
    },
    mockCheckTeamPermission: vi.fn(),
    mockIsEnabled: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ getCurrentContext: mockGetCurrentContext }));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/permissions", () => ({
    checkTeamPermission: mockCheckTeamPermission,
    TeamRole: { OWNER: "OWNER", ADMIN: "ADMIN", MEMBER: "MEMBER", VIEWER: "VIEWER" },
}));
vi.mock("@/lib/flags/service", () => ({
    FeatureFlagService: { isEnabled: mockIsEnabled },
}));

import { PUT } from "./route";

function paramsFor(id: string) {
    return { params: Promise.resolve({ id }) };
}

function putRequest(body: unknown) {
    return new Request("http://localhost/api/campaigns/campaign-1/sequence", {
        method: "PUT",
        body: JSON.stringify(body),
    }) as any;
}

describe("PUT /api/campaigns/[id]/sequence - requires at least MEMBER (OPEN-217)", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGetCurrentContext.mockResolvedValue({ userId: "user-1", teamId: "team-1" });
        mockCheckTeamPermission.mockResolvedValue(true);
        mockPrisma.campaign.findFirst.mockResolvedValue({ id: "campaign-1", teamId: "team-1", name: "Campaign" });
        mockIsEnabled.mockResolvedValue(true);
        mockPrisma.$transaction.mockImplementation(async (fn: any) =>
            fn({
                campaignSequence: {
                    findFirst: vi.fn().mockResolvedValue(null),
                    create: vi.fn().mockResolvedValue({ id: "seq-1" }),
                    update: vi.fn(),
                },
                sequenceStep: {
                    findMany: vi.fn().mockResolvedValue([]),
                    deleteMany: vi.fn(),
                    update: vi.fn(),
                    create: vi.fn(),
                },
            })
        );
        mockPrisma.sequenceStep.findMany.mockResolvedValue([]);
    });

    it("rejects a caller below MEMBER role before touching the sequence", async () => {
        mockCheckTeamPermission.mockResolvedValue(false);

        const res = await PUT(putRequest({ steps: [], senderMailboxIds: [], timezone: "UTC" }), paramsFor("campaign-1"));

        expect(res.status).toBe(403);
        expect(mockPrisma.campaign.findFirst).not.toHaveBeenCalled();
        expect(mockPrisma.$transaction).not.toHaveBeenCalled();
    });

    it("saves the sequence for a MEMBER-or-above caller", async () => {
        const res = await PUT(putRequest({ steps: [], senderMailboxIds: [], timezone: "UTC" }), paramsFor("campaign-1"));

        expect(res.status).toBe(200);
        expect(mockPrisma.$transaction).toHaveBeenCalled();
    });

    it("accepts WHATSAPP and CALL step types (both are executable by the sequence runner)", async () => {
        const res = await PUT(
            putRequest({
                steps: [
                    { stepType: "WHATSAPP", stepOrder: 0, body: "Hi there" },
                    { stepType: "CALL", stepOrder: 1, body: "Follow up call" },
                ],
                senderMailboxIds: [],
                timezone: "UTC",
            }),
            paramsFor("campaign-1")
        );

        expect(res.status).toBe(200);
        expect(mockPrisma.$transaction).toHaveBeenCalled();
    });
});

describe("PUT /api/campaigns/[id]/sequence - words the team never uses", () => {
    const step = (body: string, stepType = "EMAIL") => ({ stepType, stepOrder: 0, subject: "Hello", body });
    // The update hands back the row as it is once this save holds the lock.
    const sequence = (locked: string, before = locked) => {
        mockPrisma.campaignSequence.findFirst.mockResolvedValue({ id: "seq-1", status: before });
        mockPrisma.campaignSequence.update.mockResolvedValue({ id: "seq-1", status: locked });
    };
    const save = (...steps: object[]) => PUT(putRequest({ steps, senderMailboxIds: [], timezone: "UTC" }), paramsFor("campaign-1"));

    beforeEach(() => {
        vi.clearAllMocks();
        mockGetCurrentContext.mockResolvedValue({ userId: "user-1", teamId: "team-1" });
        mockCheckTeamPermission.mockResolvedValue(true);
        mockPrisma.campaign.findFirst.mockResolvedValue({ id: "campaign-1", teamId: "team-1", name: "Campaign", aiConfig: null });
        sequence("DRAFT");
        mockPrisma.agentMemory.findFirst.mockResolvedValue({ value: "synergy, cheap" });
        for (const model of [mockPrisma.playbookRun, mockPrisma.product, mockPrisma.landingPage]) model.findFirst.mockResolvedValue(null);
        mockPrisma.$transaction.mockImplementation((work: (tx: typeof mockPrisma) => unknown) => work(mockPrisma));
        mockPrisma.sequenceStep.findMany.mockResolvedValue([]);
    });

    it("lets a draft be saved with one: it is checked when it is switched on", async () => {
        expect((await save(step("Pure synergy"))).status).toBe(200);
    });

    it.each([
        ["running", () => sequence("ACTIVE")],
        ["started while this save waited", () => sequence("ACTIVE", "DRAFT")],
        ["paused", () => sequence("PAUSED")],
        ["a switched-on drip", () => mockPrisma.campaign.findFirst.mockResolvedValue({ id: "campaign-1", name: "C", aiConfig: { dripPlaybook: { active: true } } })],
        ["a plan's switched-on nurture", () => mockPrisma.playbookRun.findFirst.mockResolvedValue({ id: "run-1" })],
        ["used by a switched-on product", () => mockPrisma.product.findFirst.mockResolvedValue({ id: "product-1" })],
        ["a landing page's confirmation", () => mockPrisma.landingPage.findFirst.mockResolvedValue({ id: "page-1" })],
    ])("refuses it when the sequence is %s, and saves nothing", async (_name, makeLive) => {
        makeLive();
        const res = await save(step("Hi there"), { ...step("<p>Pure <b>syn</b>ergy</p>"), stepOrder: 1 });
        expect(res.status).toBe(400);
        expect((await res.json()).error).toContain('message 2: "synergy"');
        expect(mockPrisma.sequenceStep.create).not.toHaveBeenCalled();
        expect((await save(step("Hi there"), { ...step("synergy", "MANUAL_REVIEW"), stepOrder: 1 })).status).toBe(200);
    });

    it("asks only about this team", async () => {
        await save(step("Pure synergy"));
        for (const model of [mockPrisma.agentMemory, mockPrisma.playbookRun, mockPrisma.product, mockPrisma.landingPage]) {
            for (const [query] of model.findFirst.mock.calls) expect(query.where.teamId).toBe("team-1");
        }
    });
});
