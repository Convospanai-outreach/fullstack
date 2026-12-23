/**
 * The stage rules against a real, migrated Postgres: which records count as evidence, who the sweep looks at and what it
 * writes. Same guard as lead-check/leadGate.db.test.ts: it writes rows, so it runs only against a throwaway loopback
 * database (CI's API job).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const { judgeEngagement } = vi.hoisted(() => ({ judgeEngagement: vi.fn() }));
vi.mock("@/lib/ai/jev", () => ({ NOUL_YES: 0.7, judgeEngagement }));

const DISPOSABLE = ["/craftmyfunnel_api_ci", "/cmf_mcp_review"];
const target = (() => { try { return new URL(process.env["DATABASE_URL"] ?? ""); } catch { return null; } })();
const disposable = !!target && ["localhost", "127.0.0.1"].includes(target.hostname) && DISPOSABLE.includes(target.pathname);

const NOW = new Date();
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000);
const STRONG = { safeForAutomation: true, temperatureBand: "HOT", strengthPercent: 80 };

describe.skipIf(!disposable)("the stage rules with a real database", () => {
    let prisma: typeof import("@/lib/db")["prisma"];
    let rules: typeof import("./leadStageRules");
    let evidenceFor: typeof import("./leadEvidence")["evidenceFor"];
    const teams: string[] = [];

    async function newTeam(usesStageRules = true) {
        const id = `stage-db-${randomUUID()}`;
        await prisma.team.create({ data: { id, name: "Stage rules test" } });
        teams.push(id);
        await prisma.organizationPolicy.create({ data: { organizationId: id, usesStageRules } });
        const campaign = await prisma.campaign.create({ data: { teamId: id, name: "Campaign" } });
        const lead = async (over: Record<string, unknown> = {}) => (await prisma.lead.create({ data: { teamId: id, status: "CONTACTED", ...over } })).id;
        /** An email whose link was clicked so long after it was sent, and again later when given. */
        const click = async (leadId: string, sentDaysAgo: number, seconds: number, again?: number) => {
            const sent = daysAgo(sentDaysAgo);
            const at = (after: number) => new Date(sent.getTime() + after * 1000);
            const email = await prisma.email.create({ data: { leadId, campaignId: campaign.id, subject: "Hi", body: "Hi", createdAt: sent, clickedAt: at(seconds) } });
            for (const after of [seconds, again]) if (after) await prisma.emailEvent.create({ data: { teamId: id, leadId, emailId: email.id, type: "CLICK", createdAt: at(after) } });
        };
        const activity = (leadId: string, type: string, over: Record<string, unknown> = {}) => prisma.leadActivity.create({ data: { leadId, channel: "LINKEDIN", type, title: type, ...over } });
        const moved = (leadId: string, from: string, to: string, cause: string, days: number) =>
            activity(leadId, "STAGE_CHANGED", { channel: "STAGE", metadata: { from, to, cause, why: "test" }, createdAt: daysAgo(days) });
        const signal = (leadId: string, metadata: object, days = 1) =>
            prisma.shadowSignal.create({ data: { teamId: id, leadId, source: "netjana-intel", url: "netjana://x", content: "x", frictionScore: 80, metadata, createdAt: daysAgo(days) } });
        return { id, lead, click, activity, moved, signal };
    }
    const signUp = async (teamId: string, email: string) => {
        const campaign = await prisma.landingCampaign.create({ data: { teamId, name: "Landing", prompt: "Page" } });
        const page = await prisma.landingPage.create({ data: { teamId, campaignId: campaign.id, slug: `stage-db-${randomUUID()}`, renderedJson: {} } });
        await prisma.landingLead.create({ data: { teamId, campaignId: campaign.id, landingPageId: page.id, email } });
    };
    const read = (id: string) => prisma.lead.findUniqueOrThrow({ where: { id }, select: { pipelineState: true, leadScore: true, hotAt: true, updatedAt: true } });
    const stage = async (id: string) => (await read(id)).pipelineState;
    const asked = (teamId: string) => judgeEngagement.mock.calls.filter(([, team]) => team === teamId).length;
    const later = (hours: number) => new Date(Date.now() + hours * 3_600_000);
    const evidence = async (id: string) => (await evidenceFor([id])).get(id)!;

    beforeAll(async () => {
        ({ prisma } = await import("@/lib/db"));
        rules = await import("./leadStageRules");
        ({ evidenceFor } = await import("./leadEvidence"));
    }, 60_000);

    beforeEach(() => { judgeEngagement.mockReset().mockResolvedValue({ genuineInterest: 0.9, likelyAutomated: 0.1 }); });

    afterAll(async () => {
        if (!prisma) return;
        const inTeams = { teamId: { in: teams } };
        const ofLeads = { lead: inTeams };
        await prisma.auditLog.deleteMany({ where: { orgId: { in: teams } } });
        await prisma.meetingCoordinationQueue.deleteMany({ where: ofLeads });
        await prisma.emailEvent.deleteMany({ where: inTeams });
        await prisma.email.deleteMany({ where: ofLeads });
        await prisma.shadowSignal.deleteMany({ where: inTeams });
        await prisma.message.deleteMany({ where: ofLeads });
        await prisma.conversationThread.deleteMany({ where: ofLeads });
        await prisma.landingCampaign.deleteMany({ where: inTeams });
        await prisma.lead.deleteMany({ where: inTeams });
        await prisma.campaign.deleteMany({ where: inTeams });
        await prisma.organizationPolicy.deleteMany({ where: { organizationId: { in: teams } } });
        await prisma.team.deleteMany({ where: { id: { in: teams } } });
    });

    it("counts a person's click, not a mail scanner's", async () => {
        const team = await newTeam();
        const [scanner, both, person] = [await team.lead(), await team.lead(), await team.lead()];
        await team.click(scanner, 1, 3);
        await team.click(both, 1, 3, 7200);
        await team.click(person, 1, 600);

        expect((await evidence(scanner)).clicks).toEqual([]);
        expect((await evidence(both)).clicks).toEqual([{ at: expect.any(Date), secondsAfterSend: 7200 }]);
        expect((await evidence(person)).clicks).toEqual([{ at: expect.any(Date), secondsAfterSend: 600 }]);
    });

    it("counts from the moment an email went out, not from when its draft was written", async () => {
        const team = await newTeam();
        const lead = await team.lead();
        await team.click(lead, 1, 7203);
        const email = await prisma.email.findFirstOrThrow({ where: { leadId: lead } });
        await prisma.emailEvent.create({ data: { teamId: team.id, leadId: lead, emailId: email.id, type: "SENT", createdAt: new Date(email.createdAt.getTime() + 7200_000) } });
        // Logged twice: the second one is not a click either.
        await prisma.emailEvent.create({ data: { teamId: team.id, leadId: lead, emailId: email.id, type: "SENT", createdAt: new Date(email.createdAt.getTime() + 7800_000) } });

        expect((await evidence(lead)).clicks).toEqual([]);
    });

    it("counts an accepted invitation and a strong signal about the company, not a weak one", async () => {
        const team = await newTeam();
        const [strong, weak] = [await team.lead(), await team.lead()];
        await team.activity(strong, "LINKEDIN_INVITE_ACCEPTED", { createdAt: daysAgo(4) });
        await team.signal(strong, STRONG, 2);
        await team.signal(strong, { ...STRONG, safeForAutomation: false }, 0);
        await team.signal(weak, { ...STRONG, temperatureBand: "WARM", strengthPercent: 60 });

        expect(await evidence(strong)).toMatchObject({ invitationAt: daysAgo(4), signalAt: daysAgo(2) });
        expect((await evidence(weak)).signalAt).toBeNull();
    });

    it("knows a form by the lead's source, its lead ad, or its email on one of the team's landing pages", async () => {
        const team = await newTeam();
        const other = await newTeam();
        const [page, ad, known, none, stranger] = [await team.lead({ source: "landing_page" }), await team.lead(), await team.lead({ email: `Asha-${team.id}@Example.com` }), await team.lead(), await other.lead({ email: `asha-${team.id}@example.com` })];
        await team.activity(ad, "LEAD_CAPTURED", { channel: "FACEBOOK_LEADS" });
        await signUp(team.id, ` asha-${team.id}@example.com `);

        const found = await evidenceFor([page, ad, known, none, stranger]);
        expect([page, ad, known, none, stranger].map((id) => found.get(id)!.form)).toEqual([true, true, true, false, false]);
    });

    it("raises, cools and logs, one team at a time, and leaves the rest alone", async () => {
        const team = await newTeam();
        const off = await newTeam(false);
        const [clicked, form, cools, byPerson, unknown, nothing, notOn] = [
            await team.lead(), await team.lead({ source: "landing_page" }),
            await team.lead({ pipelineState: "HOT", hotAt: daysAgo(70) }), await team.lead({ pipelineState: "HOT" }), await team.lead({ pipelineState: "HOT" }),
            await team.lead(), await off.lead({ source: "landing_page" }),
        ];
        await team.click(clicked, 3, 600);
        await team.click(clicked, 1, 600);
        await team.moved(cools, "COLD", "WARM", "POINTS", 72);
        await team.moved(cools, "WARM", "HOT", "POINTS", 70);
        await team.moved(byPerson, "COLD", "WARM", "PERSON", 72);
        await team.moved(byPerson, "WARM", "HOT", "POINTS", 70);
        const before = await read(nothing);

        const preview = await rules.previewStageRules(team.id);
        expect(preview).toMatchObject({ rulesOn: true, now: { COLD: 3, WARM: 0, HOT: 3 }, then: { COLD: 2, WARM: 3, HOT: 1 }, moveCount: 4, unknownOrigin: 1 });
        expect(preview.moves.find((move) => move.leadId === clicked)).toMatchObject({ from: "COLD", to: "WARM", points: 30, why: "30 points: clicked links in 2 emails" });
        expect(await stage(clicked)).toBe("COLD");
        expect(judgeEngagement).not.toHaveBeenCalled();

        await rules.runStageRules();

        expect(await read(clicked)).toMatchObject({ pipelineState: "WARM", leadScore: 30 });
        expect([await stage(form), await stage(cools), await stage(byPerson), await stage(unknown), await stage(nothing), await stage(notOn)]).toEqual(["WARM", "COLD", "WARM", "HOT", "COLD", "COLD"]);
        expect(asked(team.id)).toBe(1);
        expect(await read(nothing)).toEqual(before);
        expect(await rules.stageReason(cools, "COLD")).toMatchObject({ cause: "POINTS", why: "0 points, Warm needs 30" });
        expect((await rules.previewStageRules(team.id)).moveCount).toBe(0);
        expect((await rules.runStageRules(later(2))).scored).toBe(0);
    });

    it("a lead Jev does not believe keeps its stage, gets its points and does not look edited", async () => {
        judgeEngagement.mockResolvedValue({ genuineInterest: 0.2, likelyAutomated: 0.1 });
        const team = await newTeam();
        const lead = await team.lead();
        await team.click(lead, 3, 600);
        await team.click(lead, 1, 600);
        const { updatedAt } = await read(lead);

        await rules.runStageRules();
        await rules.runStageRules(later(2));

        expect(await read(lead)).toMatchObject({ pipelineState: "COLD", leadScore: 30, updatedAt });
        expect(asked(team.id)).toBe(1);
    });

    it("asks again after an hour when Jev gave no answer, not at every pass", async () => {
        judgeEngagement.mockRejectedValue(new Error("Jev is down"));
        const team = await newTeam();
        const lead = await team.lead();
        await team.click(lead, 3, 600);
        await team.click(lead, 1, 600);

        await rules.runStageRules();
        await rules.runStageRules();
        expect(asked(team.id)).toBe(1);

        judgeEngagement.mockResolvedValue({ genuineInterest: 0.9, likelyAutomated: 0.1 });
        await rules.runStageRules(later(2));
        expect(await stage(lead)).toBe("WARM");
    });

    it("finds the Hot leads that did nothing for two weeks", async () => {
        const team = await newTeam();
        const hot = (days: number) => team.lead({ pipelineState: "HOT", pipelineStateChangedAt: daysAgo(days) });
        const [quiet, fresh, wrote, clicked] = [await hot(20), await hot(13), await hot(20), await hot(20)];
        await team.lead({ pipelineState: "WARM", pipelineStateChangedAt: daysAgo(40) });
        await prisma.message.create({ data: { leadId: wrote, platform: "EMAIL", direction: "INBOUND", content: "Hello", status: "received", createdAt: daysAgo(2) } });
        await prisma.message.create({ data: { leadId: quiet, platform: "EMAIL", direction: "OUTBOUND", content: "Hello", status: "sent", createdAt: daysAgo(2) } });
        await team.click(clicked, 15, 600);

        const found = await rules.quietLeads(team.id, NOW);
        expect(found.filter(({ leadId }) => leadId !== clicked)).toEqual([{ leadId: quiet, quietDays: 20 }]);
        expect(found.find(({ leadId }) => leadId === clicked)?.quietDays).toBe(14);
        expect(fresh).toBeTruthy();
    });
});
