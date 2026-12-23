import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({
    prisma: {
        lead: { findFirst: vi.fn(), findUnique: vi.fn(), update: vi.fn() },
        organizationPolicy: { findUnique: vi.fn() },
        teamMember: { findFirst: vi.fn() },
    },
}));
vi.mock("@/lib/queue", () => ({ JobQueue: {} }));
vi.mock("@/modules/rag/service/vectorStore", () => ({ embedKnowledgeItem: vi.fn() }));
vi.mock("@/modules/governance/ApprovalService", () => ({ ApprovalService: {} }));
vi.mock("@/modules/overseer/breakerService", () => ({ getBreakerState: vi.fn() }));
vi.mock("@/modules/email-campaigner/service/emailComposer", () => ({ composeNodeA: vi.fn() }));
vi.mock("@/modules/email-campaigner/service/audienceContext", () => ({ loadAudienceContext: vi.fn() }));

import { prisma } from "@/lib/db";
import { handleIntelFollowupRefresh } from "../intel-followup-worker";

const run = (strengthPercent: number) =>
    handleIntelFollowupRefresh({
        teamId: "team-a",
        leadId: "lead-1",
        signal: { signalId: "s1", safeForAutomation: true, strengthPercent, companyName: "Acme", buyingStage: "DECISION" },
    } as never);

describe("handleIntelFollowupRefresh", () => {
    const savedIn = (pipelineState: string) =>
        vi.mocked(prisma.lead.findFirst).mockResolvedValue({ id: "lead-1", teamId: "team-a", pipelineState, hotAt: null, enrichedData: {} } as never);
    const writes = () => vi.mocked(prisma.lead.update).mock.calls.map(([call]) => call);
    const automationSaved = (data: object) => {
        expect(Object.keys(data)).toEqual(["enrichedData"]);
        expect(data).toHaveProperty("enrichedData.netjana.automation.status", "completed");
    };

    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(prisma.organizationPolicy.findUnique).mockResolvedValue(null);
    });

    it("lifts a COLD or WARM lead to HOT, apart from saving the automation result", async () => {
        savedIn("WARM");

        await run(90);

        const [move, automation] = writes();
        expect(move).toMatchObject({
            where: { id: "lead-1", teamId: "team-a", pipelineState: "WARM" },
            data: { pipelineState: "HOT", hotAt: expect.any(Date), leadActivities: { create: { metadata: { cause: "SIGNAL" } } } },
        });
        automationSaved(automation!.data);
    });

    it.each([
        ["the lead already has a meeting", "MEETING_CONFIRMED", 90, false],
        ["the signal is not hot", "WARM", 50, false],
        ["the team uses the stage rules, where the signal counts as points", "WARM", 90, true],
    ])("does not touch the stage when %s", async (_why, pipelineState, strengthPercent, usesStageRules) => {
        savedIn(pipelineState);
        vi.mocked(prisma.organizationPolicy.findUnique).mockResolvedValue({ usesStageRules } as never);

        await run(strengthPercent);

        expect(writes()).toHaveLength(1);
        automationSaved(writes()[0]!.data);
    });
});
