import { beforeEach, describe, expect, it, vi } from "vitest";

const { db, enqueue, enroll, completeLinkedInRunsForLead, findDueLinkedInStep, completeManualRun, ai, critic } = vi.hoisted(() => ({
    db: {
        lead: { findFirst: vi.fn(), findMany: vi.fn(), findUnique: vi.fn(), update: vi.fn(), create: vi.fn() },
        campaignSequence: { findMany: vi.fn() },
        $queryRaw: vi.fn(),
        leadChannelStatus: { upsert: vi.fn() },
        leadActivity: { create: vi.fn(), findFirst: vi.fn() },
        systemEvent: { create: vi.fn() },
        team: { findUnique: vi.fn() },
    },
    enqueue: vi.fn(),
    enroll: vi.fn(),
    completeLinkedInRunsForLead: vi.fn(),
    findDueLinkedInStep: vi.fn(),
    completeManualRun: vi.fn(),
    ai: { generateConnectionMessage: vi.fn(), askAI: vi.fn() },
    critic: { enabled: vi.fn(() => false), review: vi.fn() },
}));

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/queue", () => ({ JobQueue: { enqueue } }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), error: vi.fn(), info: vi.fn() } }));
vi.mock("@/modules/creator-funnel/nurtureProvider", () => ({
    CmfSequenceProvider: class { enroll = enroll; },
    nurtureCanRunSteps: (steps: { stepType: string }[]) => steps.length > 0 && steps.every((step) => step.stepType === "email"),
}));

vi.mock("@/lib/aiService", () => ({ aiService: ai }));
vi.mock("@/lib/ai/linkedinDraftPrompt", () => ({ buildFollowUpPrompt: (context: string, history: string) => `FOLLOW-UP PROMPT: ${context} | ${history}` }));
vi.mock("@/lib/ai/leadConversation", () => ({ loadLeadConversation: async (leadId: string) => `history of ${leadId}` }));
vi.mock("@/modules/email-campaigner/service/linkedinCritic", () => ({ linkedinCriticEnabled: critic.enabled, reviewLinkedinDraft: critic.review }));

vi.mock("@/modules/email-campaigner/service/sequenceService", () => ({
    SequenceService: { completeLinkedInRunsForLead, findDueLinkedInStep, completeManualRun },
}));

import {
    chooseSequenceForLead,
    completeLinkedInStep,
    enrollPendingSequence,
    enrollWaitingSequences,
    listSequencesForExtension,
    markLinkedInOutreachDone,
    syncLinkedInExtensionCapture,
    writeLinkedInStepDraft,
} from "../extensionLeadCaptureService";

const capture = (payload: Record<string, unknown> = {}) =>
    syncLinkedInExtensionCapture({
        teamId: "team-a",
        userId: "user-1",
        payload: { name: "Jane Doe", linkedinUrl: "http://in.linkedin.com/in/Jane-Doe?trk=x", ...payload },
    });

describe("syncLinkedInExtensionCapture", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        db.lead.findFirst.mockResolvedValue(null);
        db.lead.findMany.mockResolvedValue([]);
        db.lead.create.mockImplementation(async ({ data }: any) => ({ id: "lead-new", isEnriched: false, ...data }));
        db.lead.update.mockImplementation(async ({ where, data }: any) => ({ id: where.id, isEnriched: false, ...data }));
        db.systemEvent.create.mockResolvedValue({});
        db.team.findUnique.mockResolvedValue({ autoEnrichCapturedLeads: true });
        enqueue.mockResolvedValue({ id: "job-1" });
    });

    it("reports the status that was saved, which the database may have set to do-not-contact", async () => {
        db.lead.create.mockImplementation(async ({ data }: any) => ({ id: "lead-new", ...data, status: "DNC" }));
        expect((await capture({ email: "jane@example.com" })).status).toBe("DNC");
        expect(db.systemEvent.create.mock.calls[0]![0].data.payload.status).toBe("DNC");
    });

    it("finds the lead a CSV import created through the stored URL form, and merges into it", async () => {
        db.lead.findFirst.mockResolvedValueOnce({ id: "lead-csv", linkedIn: "https://www.linkedin.com/in/jane-doe/", email: "jane@acme.example", emails: [], channelStatuses: [], isEnriched: false });

        const result = await capture();

        expect(db.lead.findFirst).toHaveBeenCalledWith(expect.objectContaining({
            where: { teamId: "team-a", linkedIn: "https://www.linkedin.com/in/jane-doe/" },
        }));
        expect(db.lead.create).not.toHaveBeenCalled();
        expect(result).toEqual(expect.objectContaining({ leadId: "lead-csv", matchedExisting: true }));
    });

    it("queues enrichment once per lead when the team has it on", async () => {
        const result = await capture();

        expect(db.lead.create).toHaveBeenCalledWith(expect.objectContaining({
            data: expect.objectContaining({ linkedIn: "https://www.linkedin.com/in/jane-doe/" }),
        }));
        expect(enqueue).toHaveBeenCalledWith(
            "lead_enrichment",
            { leadId: "lead-new", teamId: "team-a" },
            { teamId: "team-a", idempotencyKey: "extension_enrich_lead-new" }
        );
        expect(result.enrichmentQueued).toBe(true);
    });

    it("doesn't queue enrichment when the team turned it off", async () => {
        db.team.findUnique.mockResolvedValue({ autoEnrichCapturedLeads: false });

        const result = await capture();

        expect(enqueue).not.toHaveBeenCalled();
        expect(result.enrichmentQueued).toBe(false);
    });

    it("doesn't queue enrichment for a lead that's already enriched", async () => {
        db.lead.findFirst.mockResolvedValueOnce({ id: "lead-csv", linkedIn: "https://www.linkedin.com/in/jane-doe/", emails: [], channelStatuses: [] });
        db.lead.update.mockImplementation(async ({ where, data }: any) => ({ id: where.id, isEnriched: true, ...data }));

        const result = await capture();

        expect(enqueue).not.toHaveBeenCalled();
        expect(result.enrichmentQueued).toBe(false);
    });

    it("still saves the capture when queueing fails", async () => {
        enqueue.mockRejectedValue(new Error("queue down"));

        const result = await capture();

        expect(result).toEqual(expect.objectContaining({ success: true, leadId: "lead-new", enrichmentQueued: false }));
    });
});

describe("sequences from the extension", () => {
    const welcome = { id: "seq-1", name: "Welcome", steps: [{ stepType: "email", whatsappTemplateName: null }] };
    const linkedinOnly = { id: "seq-2", name: "LinkedIn touches", steps: [{ stepType: "linkedin_message", whatsappTemplateName: null }] };

    beforeEach(() => {
        vi.clearAllMocks();
        db.campaignSequence.findMany.mockResolvedValue([welcome, linkedinOnly]);
        db.lead.update.mockResolvedValue({});
        db.leadActivity.create.mockResolvedValue({});
        enroll.mockResolvedValue(undefined);
    });

    it("lists only switched-on sequences the engine can run", async () => {
        expect(await listSequencesForExtension("team-a")).toEqual([{ id: "seq-1", name: "Welcome", steps: 1 }]);
        expect(db.campaignSequence.findMany).toHaveBeenCalledWith(expect.objectContaining({ where: { teamId: "team-a", status: "ACTIVE" } }));
    });

    it("enrols a lead that has an email straight away", async () => {
        db.lead.findFirst.mockResolvedValue({ id: "lead-1", email: "jane@acme.example", enrichedData: { pendingSequence: { sequenceId: "old" } } });

        const result = await chooseSequenceForLead({ teamId: "team-a", userId: "user-1", leadId: "lead-1", sequenceId: "seq-1" });

        expect(enroll).toHaveBeenCalledWith({ id: "lead-1", teamId: "team-a" }, "seq-1");
        expect(db.lead.update).toHaveBeenCalledWith({ where: { id: "lead-1" }, data: { enrichedData: {} } });
        expect(result.status).toBe("ENROLLED");
    });

    it("keeps the choice for a lead with no email yet, without enrolling", async () => {
        db.lead.findFirst.mockResolvedValue({ id: "lead-1", email: null, enrichedData: { extensionCapture: {} } });

        const result = await chooseSequenceForLead({ teamId: "team-a", userId: "user-1", leadId: "lead-1", sequenceId: "seq-1" });

        expect(enroll).not.toHaveBeenCalled();
        expect(db.lead.update).toHaveBeenCalledWith({
            where: { id: "lead-1" },
            data: { enrichedData: { extensionCapture: {}, pendingSequence: expect.objectContaining({ sequenceId: "seq-1", chosenBy: "user-1" }) } },
        });
        expect(result.status).toBe("WAITING_FOR_EMAIL");
    });

    it("refuses a lead from another team and a sequence that isn't available", async () => {
        db.lead.findFirst.mockResolvedValueOnce(null);
        await expect(chooseSequenceForLead({ teamId: "team-a", userId: "user-1", leadId: "lead-x", sequenceId: "seq-1" })).rejects.toThrow("Lead not found");
        expect(db.lead.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "lead-x", teamId: "team-a" } }));

        db.lead.findFirst.mockResolvedValueOnce({ id: "lead-1", email: "jane@acme.example", enrichedData: null });
        await expect(chooseSequenceForLead({ teamId: "team-a", userId: "user-1", leadId: "lead-1", sequenceId: "seq-2" })).rejects.toThrow("Sequence not available");
        expect(enroll).not.toHaveBeenCalled();
    });

    it("enrols a waiting lead once it has an email, and clears the choice", async () => {
        db.lead.findUnique.mockResolvedValue({ id: "lead-1", teamId: "team-a", email: "jane@acme.example", enrichedData: { pendingSequence: { sequenceId: "seq-1", chosenBy: "user-1" } } });

        expect(await enrollPendingSequence("lead-1")).toBe(true);
        expect(enroll).toHaveBeenCalledWith({ id: "lead-1", teamId: "team-a" }, "seq-1");
        expect(db.lead.update).toHaveBeenCalledWith({ where: { id: "lead-1" }, data: { enrichedData: {} } });
    });

    it("clears the choice without enrolling when the sequence was switched off meanwhile", async () => {
        db.lead.findUnique.mockResolvedValue({ id: "lead-1", teamId: "team-a", email: "jane@acme.example", enrichedData: { pendingSequence: { sequenceId: "seq-gone", chosenBy: "user-1" } } });

        expect(await enrollPendingSequence("lead-1")).toBe(false);
        expect(enroll).not.toHaveBeenCalled();
        expect(db.lead.update).toHaveBeenCalledWith({ where: { id: "lead-1" }, data: { enrichedData: {} } });
    });

    it("does nothing for a lead with no choice waiting", async () => {
        db.lead.findUnique.mockResolvedValue({ id: "lead-1", teamId: "team-a", email: "jane@acme.example", enrichedData: {} });

        expect(await enrollPendingSequence("lead-1")).toBe(false);
        expect(db.lead.update).not.toHaveBeenCalled();
    });
});

describe("sweep for leads waiting on an email", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        db.campaignSequence.findMany.mockResolvedValue([{ id: "seq-1", name: "Welcome", steps: [{ stepType: "email", whatsappTemplateName: null }] }]);
        db.lead.update.mockResolvedValue({});
        db.leadActivity.create.mockResolvedValue({});
        enroll.mockResolvedValue(undefined);
    });

    it("enrols each waiting lead that now has an email, and keeps going past one that fails", async () => {
        db.$queryRaw.mockResolvedValue([{ id: "lead-1" }, { id: "lead-2" }, { id: "lead-3" }]);
        db.lead.findUnique
            .mockResolvedValueOnce({ id: "lead-1", teamId: "team-a", email: "a@acme.example", enrichedData: { pendingSequence: { sequenceId: "seq-1", chosenBy: "user-1" } } })
            .mockRejectedValueOnce(new Error("db hiccup"))
            .mockResolvedValueOnce({ id: "lead-3", teamId: "team-a", email: "c@acme.example", enrichedData: { pendingSequence: { sequenceId: "seq-1", chosenBy: "user-1" } } });

        expect(await enrollWaitingSequences()).toBe(2);
        expect(enroll).toHaveBeenCalledTimes(2);
    });
});

describe("marking LinkedIn outreach done", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        db.lead.findFirst.mockResolvedValue({ id: "lead-1", teamId: "team-a", status: "LINKEDIN_CAPTURED", channelStatuses: [], emails: [] });
        db.lead.update.mockResolvedValue({ id: "lead-1", status: "CONTACTED" });
        completeLinkedInRunsForLead.mockResolvedValue({ resumed: 1 });
    });

    it("moves on the sequences that were waiting on a LinkedIn step for that lead", async () => {
        const result = await markLinkedInOutreachDone({ teamId: "team-a", userId: "user-1", leadId: "lead-1" });

        expect(completeLinkedInRunsForLead).toHaveBeenCalledWith("team-a", "lead-1", expect.any(Date));
        expect(result).toEqual(expect.objectContaining({ success: true, status: "CONTACTED", sequencesResumed: 1 }));
    });

    it("does not look for sequences when the lead is not in the team", async () => {
        db.lead.findFirst.mockResolvedValue(null);

        await expect(markLinkedInOutreachDone({ teamId: "team-a", userId: "user-1", leadId: "lead-x" })).rejects.toThrow("Lead not found");

        expect(completeLinkedInRunsForLead).not.toHaveBeenCalled();
    });
    it("writes only while the status is still the one it read", async () => {
        await markLinkedInOutreachDone({ teamId: "team-a", userId: "user-1", leadId: "lead-1" });

        expect(db.lead.update.mock.calls[0]![0].where).toEqual({ id: "lead-1", status: "LINKEDIN_CAPTURED" });
    });

    it("treats an ENGAGED lead as already reached by email, so a COLD one becomes WARM", async () => {
        db.lead.findFirst.mockResolvedValue({ id: "lead-1", teamId: "team-a", status: "ENGAGED", pipelineState: "COLD", channelStatuses: [], emails: [] });

        await markLinkedInOutreachDone({ teamId: "team-a", userId: "user-1", leadId: "lead-1" });

        expect(db.lead.update.mock.calls[0]![0].data).toEqual({ status: "MULTI_CHANNEL_CONTACTED", pipelineState: "WARM" });
    });

    it("writes only while the stage is still the one it read", async () => {
        db.lead.findFirst.mockResolvedValue({ id: "lead-1", teamId: "team-a", status: "CONTACTED", pipelineState: "COLD", channelStatuses: [], emails: [{ id: "e1" }] });

        await markLinkedInOutreachDone({ teamId: "team-a", userId: "user-1", leadId: "lead-1" });

        expect(db.lead.update.mock.calls[0]![0].where).toEqual({ id: "lead-1", status: "CONTACTED", pipelineState: "COLD" });
    });

    it.each(["DNC", "QUALIFIED"])("keeps a %s status", async (status) => {
        db.lead.findFirst.mockResolvedValue({ id: "lead-1", teamId: "team-a", status, channelStatuses: [], emails: [] });

        await markLinkedInOutreachDone({ teamId: "team-a", userId: "user-1", leadId: "lead-1" });

        expect(db.lead.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ status }) }));
    });

    it.each(["HOT", "COORDINATING", "MEETING_CONFIRMED"])("does not move a %s lead back to WARM", async (pipelineState) => {
        db.lead.findFirst.mockResolvedValue({ id: "lead-1", teamId: "team-a", status: "CONTACTED", pipelineState, channelStatuses: [], emails: [{ id: "e1" }] });

        await markLinkedInOutreachDone({ teamId: "team-a", userId: "user-1", leadId: "lead-1" });

        expect(db.lead.update.mock.calls[0]![0].data.pipelineState).toBe(pipelineState);
    });

    it.each(["COLD", null])("still moves a %s lead to WARM once both channels are touched", async (pipelineState) => {
        db.lead.findFirst.mockResolvedValue({ id: "lead-1", teamId: "team-a", status: "CONTACTED", pipelineState, channelStatuses: [], emails: [{ id: "e1" }] });

        await markLinkedInOutreachDone({ teamId: "team-a", userId: "user-1", leadId: "lead-1" });

        expect(db.lead.update.mock.calls[0]![0].data.pipelineState).toBe("WARM");
    });
});

describe("marking one LinkedIn sequence step done", () => {
    const step = { teamId: "team-a", userId: "user-1", runId: "run-1" };

    beforeEach(() => {
        vi.clearAllMocks();
        db.lead.findFirst.mockResolvedValue({ id: "lead-1", teamId: "team-a", status: "LINKEDIN_CAPTURED", channelStatuses: [], emails: [] });
        db.lead.update.mockResolvedValue({ id: "lead-1", status: "CONTACTED" });
        findDueLinkedInStep.mockResolvedValue({ leadId: "lead-1", action: "Send invitation", reachesPerson: true });
        completeManualRun.mockResolvedValue({ resumed: true });
    });

    it("records the outreach on the lead, then moves that one sequence on", async () => {
        const result = await completeLinkedInStep(step);

        expect(db.leadChannelStatus.upsert).toHaveBeenCalledWith(expect.objectContaining({
            where: { leadId_channel: { leadId: "lead-1", channel: "LINKEDIN" } },
            update: expect.objectContaining({ status: "CONTACTED" }),
        }));
        expect(db.leadActivity.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ leadId: "lead-1", notes: "Sequence step: Send invitation", createdBy: "user-1" }),
        });
        expect(findDueLinkedInStep).toHaveBeenCalledWith("team-a", "run-1", "user-1");
        expect(completeManualRun).toHaveBeenCalledWith("team-a", "run-1", expect.any(Date));
        expect(db.lead.update.mock.invocationCallOrder[0]).toBeLessThan(completeManualRun.mock.invocationCallOrder[0]);
        expect(completeLinkedInRunsForLead).not.toHaveBeenCalled();
        expect(result).toEqual({ success: true, action: "Send invitation", sequenceResumed: true });
    });

    it("does not call a profile visit outreach", async () => {
        findDueLinkedInStep.mockResolvedValue({ leadId: "lead-1", action: "Visit profile", reachesPerson: false });

        await completeLinkedInStep(step);

        expect(db.lead.update).not.toHaveBeenCalled();
        expect(db.leadActivity.create).not.toHaveBeenCalled();
        expect(completeManualRun).toHaveBeenCalledWith("team-a", "run-1", expect.any(Date));
    });

    it("refuses a step that is not waiting", async () => {
        findDueLinkedInStep.mockResolvedValue(null);

        await expect(completeLinkedInStep(step)).rejects.toThrow("Step not found");

        expect(completeManualRun).not.toHaveBeenCalled();
    });

    it("leaves the step waiting when the lead could not be updated", async () => {
        db.lead.update.mockRejectedValue(new Error("db down"));

        await expect(completeLinkedInStep(step)).rejects.toThrow("db down");

        expect(completeManualRun).not.toHaveBeenCalled();
    });
});

describe("writing a fresh draft for one LinkedIn sequence step", () => {
    const step = { teamId: "team-a", userId: "user-1", runId: "run-1" };

    beforeEach(() => {
        vi.clearAllMocks();
        critic.enabled.mockReturnValue(false);
        db.lead.findFirst.mockResolvedValue({ enrichedData: { headline: "VP Sales at Acme" }, linkedIn: "https://www.linkedin.com/in/jane-doe/" });
        findDueLinkedInStep.mockResolvedValue({ leadId: "lead-1", action: "Send chat message", reachesPerson: true, draftKind: "followUp" });
        ai.askAI.mockResolvedValue("Hi Jane, following up on Acme's sales hiring.");
        ai.generateConnectionMessage.mockResolvedValue("Hi Jane, would like to connect.");
    });

    it("writes a message from the lead's profile, billed to the team, and saves nothing", async () => {
        const result = await writeLinkedInStepDraft(step);

        expect(findDueLinkedInStep).toHaveBeenCalledWith("team-a", "run-1", "user-1");
        expect(db.lead.findFirst).toHaveBeenCalledWith(expect.objectContaining({
            where: { id: "lead-1", OR: [{ teamId: "team-a" }, { campaign: { teamId: "team-a" } }] },
        }));
        expect(ai.askAI).toHaveBeenCalledWith('FOLLOW-UP PROMPT: {"headline":"VP Sales at Acme"} | history of lead-1', "team-a", { surface: "HELPER", taskType: "LINKEDIN_FOLLOW_UP" });
        expect(result).toEqual({ success: true, action: "Send chat message", message: "Hi Jane, following up on Acme's sales hiring." });
        expect(db.lead.update).not.toHaveBeenCalled();
        expect(completeManualRun).not.toHaveBeenCalled();
    });

    it("writes an invitation note for an invitation step", async () => {
        findDueLinkedInStep.mockResolvedValue({ leadId: "lead-1", action: "Send invitation", reachesPerson: true, draftKind: "connect" });

        const result = await writeLinkedInStepDraft(step);

        expect(ai.generateConnectionMessage).toHaveBeenCalledWith('{"headline":"VP Sales at Acme"}', "team-a");
        expect(ai.askAI).not.toHaveBeenCalled();
        expect(result.message).toBe("Hi Jane, would like to connect.");
    });

    it("keeps an invitation note within LinkedIn's limit", async () => {
        findDueLinkedInStep.mockResolvedValue({ leadId: "lead-1", action: "Send invitation", reachesPerson: true, draftKind: "connect" });
        ai.generateConnectionMessage.mockResolvedValue("word ".repeat(200));

        const result = await writeLinkedInStepDraft(step);

        expect(result.message.length).toBeLessThanOrEqual(200);
    });

    it("runs the critic when it is switched on", async () => {
        critic.enabled.mockReturnValue(true);
        critic.review.mockResolvedValue({ text: "Hi Jane, reviewed note." });

        const result = await writeLinkedInStepDraft(step);

        expect(critic.review).toHaveBeenCalledWith("followUp", '{"headline":"VP Sales at Acme"}', "Hi Jane, following up on Acme's sales hiring.", "team-a");
        expect(result.message).toBe("Hi Jane, reviewed note.");
    });

    it("refuses a step that is not waiting on this person, without calling the AI", async () => {
        findDueLinkedInStep.mockResolvedValue(null);

        await expect(writeLinkedInStepDraft(step)).rejects.toThrow("Step not found");

        expect(ai.askAI).not.toHaveBeenCalled();
        expect(ai.generateConnectionMessage).not.toHaveBeenCalled();
    });

    it("refuses a step with nothing to write, such as a profile visit", async () => {
        findDueLinkedInStep.mockResolvedValue({ leadId: "lead-1", action: "Visit profile", reachesPerson: false, draftKind: null });

        await expect(writeLinkedInStepDraft(step)).rejects.toThrow("This step has no message to write");

        expect(ai.askAI).not.toHaveBeenCalled();
    });

    it("refuses a lead in another team", async () => {
        db.lead.findFirst.mockResolvedValue(null);

        await expect(writeLinkedInStepDraft(step)).rejects.toThrow("Lead not found");

        expect(ai.askAI).not.toHaveBeenCalled();
    });
});

describe("syncLinkedInExtensionCapture - capturing a saved lead again", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        db.lead.findMany.mockResolvedValue([]);
        db.lead.update.mockImplementation(async ({ where, data }: any) => ({ id: where.id, isEnriched: true, ...data }));
        db.systemEvent.create.mockResolvedValue({});
        db.team.findUnique.mockResolvedValue({ autoEnrichCapturedLeads: false });
    });
    const saved = (over: Record<string, unknown>) => db.lead.findFirst.mockResolvedValueOnce({
        id: "lead-old", linkedIn: "https://www.linkedin.com/in/jane-doe/", emails: [], channelStatuses: [], pipelineState: "COLD", ...over,
    });
    const written = () => db.lead.update.mock.calls[0]![0].data;

    it.each(["DNC", "OPT_OUT", "STOPPED", "QUALIFIED", "MEETING_SCHEDULED", "PROPOSAL_SENT", "CONVERTED", "MULTI_CHANNEL_CONTACTED"])("keeps %s", async (status) => {
        saved({ status });

        await capture();

        expect(written().status).toBe(status);
    });

    it("treats an ENGAGED lead as already reached by email: two channels, so a COLD one becomes WARM", async () => {
        saved({ status: "ENGAGED", pipelineState: "COLD" });

        await capture();

        expect(written().status).toBe("MULTI_CHANNEL_ENGAGED");
        expect(written().pipelineState).toBe("WARM");
    });

    it("writes only while the status is still the one it read", async () => {
        saved({ status: "CONTACTED" });

        await capture();

        expect(db.lead.update.mock.calls[0]![0].where).toEqual({ id: "lead-old", status: "CONTACTED" });
    });

    it("does not move a HOT lead back to WARM", async () => {
        saved({ status: "CONTACTED", pipelineState: "HOT", emails: [{ id: "e1" }] });

        await capture();

        expect(written().pipelineState).toBe("HOT");
    });

    it("still moves a COLD lead to WARM once both channels are touched", async () => {
        saved({ status: "CONTACTED", pipelineState: "COLD", emails: [{ id: "e1" }] });

        await capture();

        expect(written().pipelineState).toBe("WARM");
    });
});
