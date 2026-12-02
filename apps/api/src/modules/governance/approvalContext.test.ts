import { beforeEach, describe, expect, it, vi } from "vitest";
import { maskForLLM } from "@/lib/ai/piiMask";

const h = vi.hoisted(() => ({
    approvals: [] as any[],
    leads: [] as any[],
    campaigns: [] as any[],
    brief: vi.fn(),
    emailCount: vi.fn(),
    crystalKey: vi.fn(),
    summarize: vi.fn(),
    update: vi.fn(),
}));

// The where clauses are applied for real, so a lookup that forgets the team returns another team's row.
vi.mock("@/lib/db", () => {
    const pick = (rows: () => any[]) => async ({ where }: any) => rows().find((r) => Object.entries(where).every(([k, v]) => r[k] === v)) ?? null;
    return {
    prisma: {
        approvalRequest: { findFirst: pick(() => h.approvals), updateMany: h.update },
        lead: { findFirst: pick(() => h.leads) },
        campaign: { findFirst: pick(() => h.campaigns) },
        email: { count: h.emailCount },
    },
    };
});
vi.mock("@/modules/caller/CallerBriefService", () => ({ CallerBriefService: { getBrief: h.brief } }));
vi.mock("@/modules/crystal-knows/crystalCredentials", () => ({ teamHasCrystalApiKey: h.crystalKey }));
vi.mock("@/lib/aiService", () => ({ aiService: { summarizeApprovalConversation: h.summarize } }));

import { approvalLeadId, buildApprovalContext, conversationForSummary, summarizeApprovalContext } from "./approvalContext";

const day = (n: number) => new Date(Date.UTC(2026, 10, n, 9));
const brief = (over: any = {}) => ({
    lead: { id: "lead-a", fullName: "Priya Nair", company: "Fieldstone", jobTitle: "COO", replyOutcome: "interested" },
    crystal: { discType: "Di", archetype: "Driver", prompt: "Be brief and direct." },
    outreach: { opened: 2, clicked: 1, replied: 1 },
    timeline: [
        { at: day(22), channel: "EMAIL", kind: "inbound", summary: "Sounds good,   send pricing for 10 seats." },
        { at: day(21), channel: "EMAIL", kind: "replied", summary: "Re: pipeline reviews" },
        { at: day(20), channel: "EMAIL", kind: "opened", summary: "Pipeline reviews" },
        { at: day(19), channel: "EMAIL", kind: "sent", summary: "Pipeline reviews" },
    ],
    ...over,
});

beforeEach(() => {
    vi.clearAllMocks();
    h.approvals = [
        { id: "ap-1", teamId: "team-a", actionType: "MESSAGE_SEND", entityId: "lead-a:EMAIL", payload: { leadId: "lead-a", channel: "EMAIL", subject: "Pricing", body: "Hi" }, contextSummary: null, contextSummaryAt: null },
        { id: "ap-other", teamId: "team-b", actionType: "MESSAGE_SEND", entityId: "lead-b:EMAIL", payload: { leadId: "lead-b" }, contextSummary: null, contextSummaryAt: null },
    ];
    h.leads = [{ id: "lead-a", teamId: "team-a", campaignId: "camp-a" }];
    h.campaigns = [
        { id: "camp-a", teamId: "team-a", icp: { name: "Indian SaaS COOs", criteria: { industries: ["SaaS"], buyerTitles: ["COO"], geographies: ["India"] } } },
        { id: "camp-b", teamId: "team-b", icp: { name: "Other team ICP", criteria: {} } },
    ];
    h.brief.mockImplementation(async (leadId: string, teamId: string) => (leadId === "lead-a" && teamId === "team-a" ? brief() : null));
    h.emailCount.mockResolvedValue(2);
    h.crystalKey.mockResolvedValue(true);
    h.summarize.mockResolvedValue("- Asked for pricing for 10 seats.");
    h.update.mockResolvedValue({ count: 1 });
});

describe("which lead an approval is about", () => {
    it.each<[string, any, string | null]>([
        ["a held message, from its payload", { actionType: "MESSAGE_SEND", entityId: "x:EMAIL", payload: { leadId: "lead-1" } }, "lead-1"],
        ["a held message without one, from its entity id", { actionType: "MESSAGE_SEND", entityId: "lead-2:MESSAGE", payload: {} }, "lead-2"],
        ["a first campaign draft", { actionType: "SEND_EMAIL_DRAFT", entityId: "email-1", payload: { leadId: "lead-3" } }, "lead-3"],
        ["a draft without a lead", { actionType: "SEND_EMAIL_DRAFT", entityId: "email-1", payload: {} }, null],
        ["a campaign start", { actionType: "CAMPAIGN_START", entityId: "camp-1", payload: { leadId: "lead-4" } }, null],
    ])("%s", (_name, approval, expected) => {
        expect(approvalLeadId(approval)).toBe(expected);
    });
});

describe("building the capsule", () => {
    it("gives the facts, the ICP and the personality, without inventing a step", async () => {
        const context = await buildApprovalContext("ap-1", "team-a");
        expect(context).toMatchObject({
            lead: { id: "lead-a", name: "Priya Nair", company: "Fieldstone", jobTitle: "COO" },
            channel: "EMAIL",
            history: { emailsSent: 2, opened: 2, clicked: 1, replies: 1, lastTouchAt: day(22) },
            lastReply: { at: day(22), text: "Sounds good, send pricing for 10 seats.", outcome: "interested" },
            icp: { name: "Indian SaaS COOs", industries: ["SaaS"], roles: ["COO"], markets: ["India"] },
            personality: { discType: "Di", archetype: "Driver", guidance: "Be brief and direct." },
            crystalConfigured: true,
            summary: null,
        });
        expect(context).not.toHaveProperty("step");
        // Opens and the subject-only reply marker are not conversation.
        expect(context!.timeline.map((t) => t.kind)).toEqual(["inbound", "sent"]);
        expect(h.emailCount).toHaveBeenCalledWith({ where: { leadId: "lead-a", status: { in: ["sent", "bounced"] } } });
    });

    it("shows nothing for another team's approval, or a lead outside the team", async () => {
        expect(await buildApprovalContext("ap-other", "team-a")).toBeNull();
        h.approvals[0].payload.leadId = "lead-b";
        expect(await buildApprovalContext("ap-1", "team-a")).toBeNull();
        expect(h.brief).toHaveBeenCalledWith("lead-b", "team-a");
    });

    it("reads the approval itself only within the team, even if it names this team's lead", async () => {
        h.approvals[1].payload.leadId = "lead-a";
        expect(await buildApprovalContext("ap-other", "team-a")).toBeNull();
        expect(h.brief).not.toHaveBeenCalled();
    });

    it("shows no summary that has no date", async () => {
        h.approvals[0].contextSummary = "half-written";
        expect((await buildApprovalContext("ap-1", "team-a"))!.summary).toBeNull();
    });

    it("never reads another team's campaign for the ICP", async () => {
        h.approvals[0].payload.campaignId = "camp-b";
        expect((await buildApprovalContext("ap-1", "team-a"))!.icp).toBeNull();
    });

    it("says when there is no personality, no reply and no Crystal key", async () => {
        h.brief.mockResolvedValue(brief({ crystal: null, outreach: { opened: 0, clicked: 0, replied: 0 }, timeline: [{ at: day(19), channel: "EMAIL", kind: "sent", summary: "Hello" }] }));
        h.crystalKey.mockRejectedValue(new Error("db"));
        expect(await buildApprovalContext("ap-1", "team-a")).toMatchObject({ personality: null, lastReply: null, crystalConfigured: false, history: { replies: 0 } });
    });
});

describe("the AI summary", () => {
    it("is made once, stored only in its own columns, and passes the lead's name for masking", async () => {
        const first = await summarizeApprovalContext("ap-1", "team-a", "user-1");
        expect(first!.text).toBe("- Asked for pricing for 10 seats.");
        expect(h.summarize).toHaveBeenCalledWith(expect.stringContaining("Prospect (email): Sounds good"), "team-a", { actorId: "user-1", piiNames: ["Priya Nair"] });
        expect(h.update).toHaveBeenCalledWith({ where: { id: "ap-1", teamId: "team-a" }, data: { contextSummary: first!.text, contextSummaryAt: first!.at } });
        // The held text that approval sends is never written.
        expect(JSON.stringify(h.update.mock.calls)).not.toContain("payload");

        h.approvals[0].contextSummary = first!.text;
        h.approvals[0].contextSummaryAt = first!.at;
        expect(await summarizeApprovalContext("ap-1", "team-a", "user-1")).toEqual(first);
        expect(h.summarize).toHaveBeenCalledTimes(1);
    });

    it("makes nothing for another team's approval", async () => {
        expect(await summarizeApprovalContext("ap-other", "team-a", "user-1")).toBeNull();
        expect(h.summarize).not.toHaveBeenCalled();
        expect(h.update).not.toHaveBeenCalled();
    });

    it("for a team with masking, the prompt carries no name or email address", async () => {
        h.brief.mockResolvedValue(brief({ timeline: [{ at: day(22), channel: "EMAIL", kind: "inbound", summary: "I'm Priya Nair, write to priya@fieldstone.example" }] }));
        const text = conversationForSummary((await buildApprovalContext("ap-1", "team-a"))!, "Pricing");
        const masked = maskForLLM({ prompt: text }, ["Priya Nair"], true).prompt;
        expect(masked).not.toMatch(/Priya|Nair|priya@fieldstone\.example/);
        expect(text.split("\n").at(-1)).toBe("Next email waiting for approval, subject: Pricing");
    });
});
