import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({
    prisma: {
        lead: { findFirst: vi.fn(), findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn() },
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
    beforeEach(() => {
        vi.clearAllMocks();
        vi.mocked(prisma.lead.findFirst).mockResolvedValue({ id: "lead-1", teamId: "team-a", pipelineState: "MEETING_CONFIRMED", hotAt: null, enrichedData: {} } as never);
    });

    it("lifts only a COLD or WARM lead to HOT, apart from saving the automation result", async () => {
        await run(90);

        expect(prisma.lead.updateMany).toHaveBeenCalledExactlyOnceWith({
            where: { id: "lead-1", pipelineState: { in: ["COLD", "WARM"] } },
            data: { pipelineState: "HOT", pipelineStateChangedAt: expect.any(Date), hotAt: expect.any(Date) },
        });
        const { data } = vi.mocked(prisma.lead.update).mock.calls[0]![0];
        expect(Object.keys(data)).toEqual(["enrichedData"]);
        expect(data).toHaveProperty("enrichedData.netjana.automation.status", "completed");
    });

    it("does not touch the stage when the signal is not hot", async () => {
        await run(50);

        expect(prisma.lead.updateMany).not.toHaveBeenCalled();
        expect(Object.keys(vi.mocked(prisma.lead.update).mock.calls[0]![0].data)).toEqual(["enrichedData"]);
    });
});
