/**
 * The lead gate against a real, migrated Postgres: which leads it holds, what a decision changes and what wakes held
 * work are all SQL, which the mocked tests can't check. Same guard as crm/deleteLeads.db.test.ts: it writes rows, so
 * it runs only against a throwaway loopback database (CI's API job).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const { judgeLeadFit } = vi.hoisted(() => ({ judgeLeadFit: vi.fn() }));
vi.mock("@/lib/ai/jev", () => ({ NOUL_YES: 0.7, judgeLeadFit }));

const DISPOSABLE = ["/craftmyfunnel_api_ci", "/cmf_mcp_review"];
const target = (() => { try { return new URL(process.env["DATABASE_URL"] ?? ""); } catch { return null; } })();
const disposable = !!target && ["localhost", "127.0.0.1"].includes(target.hostname) && DISPOSABLE.includes(target.pathname);

const MANAGER = 'Title has no function: "Sr. Manager"';
const ENGINEER = 'Wrong title: "Software Engineer"';

describe.skipIf(!disposable)("the lead gate with a real database", () => {
    let prisma: typeof import("@/lib/db")["prisma"];
    let gate: typeof import("./leadGate");
    let decideLeads: typeof import("./leadDecisions")["decideLeads"];
    let report: typeof import("./leadCheckReport");
    let runLeadChecks: typeof import("./leadCheckService")["runLeadChecks"];
    const teams: string[] = [];
    const userId = `gate-db-${randomUUID()}`;

    /** A team with the switch on, one audience and one campaign for it. */
    async function newTeam(criteria: object = { buyerTitles: ["Facility Head"], geographies: ["India"] }, requiresLeadCheck = true) {
        const id = `gate-db-${randomUUID()}`;
        await prisma.team.create({ data: { id, name: "Lead gate test" } });
        teams.push(id);
        await prisma.organizationPolicy.create({ data: { organizationId: id, requiresLeadCheck } });
        const icp = await prisma.iCP.create({ data: { teamId: id, name: "Hospitals", criteria } });
        const campaign = await prisma.campaign.create({ data: { teamId: id, name: "Campaign", icpId: icp.id } });
        const lead = async (jobTitle: string | null, over: Record<string, unknown> = {}) =>
            (await prisma.lead.create({ data: { teamId: id, campaignId: campaign.id, jobTitle, location: "Mumbai, India", ...over } })).id;
        const decide = (over: Partial<Parameters<typeof decideLeads>[0]>) => decideLeads({ teamId: id, userId, icpId: icp.id, label: MANAGER, decision: "PASS", ...over });
        return { id, icpId: icp.id, campaignId: campaign.id, lead, decide };
    }
    /** Someone fills in a form on one of the team's landing pages. */
    const signUp = async (teamId: string, email: string) => {
        const campaign = await prisma.landingCampaign.create({ data: { teamId, name: "Landing", prompt: "Page" } });
        const page = await prisma.landingPage.create({ data: { teamId, campaignId: campaign.id, slug: `gate-db-${randomUUID()}`, renderedJson: {} } });
        await prisma.landingLead.create({ data: { teamId, campaignId: campaign.id, landingPageId: page.id, email } });
    };
    const goes = async (leadId: string) => { const answer = await gate.leadGate({ leadId }); return answer.go ? "go" : answer.reason; };
    const check = (leadId: string) => prisma.leadCheck.findFirstOrThrow({ where: { leadId }, select: { verdict: true, label: true, decision: true, decidedById: true, decidedAt: true } });
    const icpOf = (id: string) => prisma.iCP.findUniqueOrThrow({ where: { id }, select: { updatedAt: true, leadDecisions: true } });

    beforeAll(async () => {
        ({ prisma } = await import("@/lib/db"));
        gate = await import("./leadGate");
        ({ decideLeads } = await import("./leadDecisions"));
        report = await import("./leadCheckReport");
        ({ runLeadChecks } = await import("./leadCheckService"));
        await prisma.user.create({ data: { id: userId, email: `${userId}@example.com`, name: "Asha" } });
    }, 60_000);

    beforeEach(() => { judgeLeadFit.mockReset().mockResolvedValue({ noSay: 0, outsideIndustry: 0, sellerOrCompetitor: 0 }); });

    afterAll(async () => {
        if (!prisma) return;
        const where = { teamId: { in: teams } };
        await prisma.job.deleteMany({ where: { payload: { path: ["test"], equals: userId } } });
        await prisma.whatsAppMessage.deleteMany({ where: { lead: where } });
        await prisma.email.deleteMany({ where: { lead: where } });
        await prisma.campaignSequence.deleteMany({ where });
        await prisma.landingCampaign.deleteMany({ where });
        await prisma.lead.deleteMany({ where });
        await prisma.campaign.deleteMany({ where });
        await prisma.iCP.deleteMany({ where });
        await prisma.organizationPolicy.deleteMany({ where: { organizationId: { in: teams } } });
        await prisma.auditLog.deleteMany({ where: { orgId: { in: teams } } });
        await prisma.team.deleteMany({ where: { id: { in: teams } } });
        await prisma.user.deleteMany({ where: { id: userId } });
    }, 60_000);

    // In this file because two files that sweep the same database at once would get in each other's way.
    it("asks Jev again when what the team sells changed, but not for another setting or for a lead a person answered for", async () => {
        const team = await newTeam();
        const lead = await team.lead("Facility Head");
        const weSell = async (aiConfig?: object) => {
            if (aiConfig) await prisma.team.update({ where: { id: team.id }, data: { aiConfig } });
            judgeLeadFit.mockClear();
            await runLeadChecks();
            return judgeLeadFit.mock.calls.filter(([, teamId]) => teamId === team.id).map(([asked]) => asked.weSell);
        };
        const offer = { products_or_services: ["Facility management"], value_proposition: "One vendor" };

        expect(await weSell()).toEqual([undefined]); // new lead, no website scan yet
        expect(await weSell()).toEqual([]);
        expect(await weSell({ companyProfile: offer })).toEqual(["Facility management. One vendor"]);
        expect(await weSell({ tone: "warm", companyProfile: { ...offer, summary: "Rewritten" } })).toEqual([]);
        expect(await weSell({ companyProfile: { ...offer, value_proposition: "Half the cost" } })).toEqual(["Facility management. Half the cost"]);
        expect(await weSell()).toEqual([]);

        judgeLeadFit.mockResolvedValue({ noSay: 0.9, outsideIndustry: 0, sellerOrCompetitor: 0 });
        expect(await weSell({ companyProfile: offer })).toHaveLength(1);
        expect(await goes(lead)).toBe("LEAD_CHECK_HELD");
        await team.decide({ label: (await check(lead)).label, leadIds: [lead] });
        expect(await weSell({ companyProfile: { ...offer, value_proposition: "New" } })).toEqual([]);
        expect(await goes(lead)).toBe("go");
    }, 60_000);

    it("checks a small team's lead in the same sweep as another team's large import", async () => {
        const [large, small] = [await newTeam(), await newTeam()];
        await prisma.lead.createMany({ data: Array.from({ length: 450 }, (_, i) => ({ id: `000-${large.id}-${i}`, teamId: large.id, campaignId: large.campaignId, jobTitle: "Facility Head", location: "Pune, India" })) });
        const lead = await small.lead("Facility Head");

        await runLeadChecks();
        expect(await goes(lead)).toBe("go");
        expect(await prisma.leadCheck.count({ where: { teamId: large.id } })).toBeGreaterThan(0);
        await prisma.lead.deleteMany({ where: { teamId: large.id } });
    }, 60_000);

    it("holds every lead that is not Pass, and asks again soon about one that is not checked", async () => {
        const team = await newTeam();
        const [right, unclear, wrong] = [await team.lead("Facility Head"), await team.lead("Sr. Manager"), await team.lead("Software Engineer")];
        expect(await Promise.all([right, unclear, wrong].map(goes))).toEqual(["LEAD_CHECK_WAITING", "LEAD_CHECK_WAITING", "LEAD_CHECK_WAITING"]);

        await runLeadChecks();
        expect(await Promise.all([right, unclear, wrong].map(goes))).toEqual(["go", "LEAD_CHECK_HELD", "LEAD_CHECK_HELD"]);
        expect([...(await gate.heldLeads([right, unclear, wrong])).keys()].sort()).toEqual([unclear, wrong].sort());

        // Edited after the check: the verdict is about another person now.
        await prisma.lead.update({ where: { id: right }, data: { jobTitle: "Software Engineer" } });
        expect(await goes(right)).toBe("LEAD_CHECK_WAITING");
        await runLeadChecks();
        expect(await goes(right)).toBe("LEAD_CHECK_HELD");

        judgeLeadFit.mockRejectedValue(new Error("Jev is down"));
        const waiting = await team.lead("Facility Head");
        await runLeadChecks();
        expect((await check(waiting)).verdict).toBe("WAITING");
        expect(await goes(waiting)).toBe("LEAD_CHECK_WAITING");
    }, 60_000);

    it("holds nothing with the switch off, without a policy, without an audience, or for an unknown lead", async () => {
        const off = await newTeam(undefined, false);
        const lead = await off.lead("Software Engineer");
        await runLeadChecks();
        expect((await check(lead)).verdict).toBe("REJECT");
        expect(await goes(lead)).toBe("go");
        await prisma.organizationPolicy.delete({ where: { organizationId: off.id } });
        expect(await goes(lead)).toBe("go");

        const on = await newTeam();
        const noAudience = await prisma.campaign.create({ data: { teamId: on.id, name: "No audience" } });
        expect(await goes(await on.lead("Software Engineer", { campaignId: null }))).toBe("go");
        expect(await goes(await on.lead("Software Engineer", { campaignId: noAudience.id }))).toBe("go");
        expect(await goes("no-such-lead")).toBe("go");
    }, 60_000);

    it("holds the leads of an audience that names no job title", async () => {
        const team = await newTeam({ industries: ["Healthcare"] });
        const lead = await team.lead("Facility Head");
        await runLeadChecks();
        expect(await goes(lead)).toBe("LEAD_CHECK_HELD");
        await expect(report.leadCheckReport(team.id)).resolves.toMatchObject({ gateOn: true, notReady: [{ icpId: team.icpId, audience: "Hospitals" }] });
    }, 60_000);

    it("is for first contact only: it reads what was really sent or received", async () => {
        const [team, otherTeam] = [await newTeam(), await newTeam()];
        const sequence = await prisma.campaignSequence.create({ data: { teamId: team.id, campaignId: team.campaignId, name: "Sequence" } });
        const step = async (stepType: string, stepOrder: number) => (await prisma.sequenceStep.create({ data: { teamId: team.id, sequenceId: sequence.id, stepOrder, stepType } })).id;
        const [invite, visit] = [await step("LI-INVITE", 1), await step("li_visit", 2)];
        const run = async (leadId: string, sequenceStepId: string, status: string) => {
            const enrollment = await prisma.sequenceEnrollment.create({ data: { teamId: team.id, sequenceId: sequence.id, leadId, campaignId: team.campaignId } });
            await prisma.sequenceStepRun.create({ data: { teamId: team.id, enrollmentId: enrollment.id, sequenceStepId, leadId, status, scheduledAt: new Date() } });
        };
        const email = (leadId: string, status: string) => prisma.email.create({ data: { leadId, campaignId: team.campaignId, status, subject: "Hi", body: "Hello" } });
        const message = (leadId: string, direction: string, platform: string, status: string) => prisma.message.create({ data: { leadId, direction, platform, status, content: "Hello" } });
        const whatsApp = (leadId: string, direction: string, status: string) => prisma.whatsAppMessage.create({ data: { leadId, teamId: team.id, direction, status, body: "Hello" } });
        const activity = (leadId: string, type: string, channel = "OTHER") => prisma.leadActivity.create({ data: { leadId, type, channel, title: "Activity" } });

        const contacted: Record<string, (id: string) => Promise<unknown>> = {
            "email sent": (id) => email(id, "sent"),
            "email bounced": (id) => email(id, "bounced"),
            "LinkedIn message sent": (id) => message(id, "OUTBOUND", "LINKEDIN", "sent"),
            "email received": (id) => message(id, "INBOUND", "EMAIL", "received"),
            "WhatsApp sent": (id) => whatsApp(id, "OUTBOUND", "sent"),
            "WhatsApp received": (id) => whatsApp(id, "INBOUND", "received"),
            "LinkedIn done from the extension": (id) => activity(id, "LINKEDIN_OUTREACH_DONE"),
            "called": (id) => activity(id, "CALL_CONTACTED"),
            "replied, noted by a person": (id) => activity(id, "EMAIL_REPLIED"),
            "came from a lead ad": (id) => activity(id, "LEAD_CAPTURED", "FACEBOOK_LEADS"),
            "came from our form": (id) => prisma.lead.update({ where: { id }, data: { source: "landing_page" } }),
            "filled in our form, and we already had the lead": async (id) => {
                await prisma.lead.update({ where: { id }, data: { source: "csv", email: `${id}@example.com` } });
                await signUp(team.id, ` ${id.toUpperCase()}@Example.com`);
            },
            "invitation ticked off as done": (id) => run(id, invite, "COMPLETED"),
        };
        const notContacted: Record<string, (id: string) => Promise<unknown>> = {
            "email draft": (id) => email(id, "draft"),
            "email that failed": (id) => email(id, "failed"),
            "message draft": (id) => message(id, "OUTBOUND", "LINKEDIN", "draft"),
            "a note by the team": (id) => message(id, "INBOUND", "INTERNAL_NOTE", "received"),
            "WhatsApp that failed": (id) => whatsApp(id, "OUTBOUND", "failed"),
            "another activity": (id) => activity(id, "NOTE_ADDED"),
            "a form of another team": async (id) => {
                await prisma.lead.update({ where: { id }, data: { email: `${id}@example.com` } });
                await signUp(otherTeam.id, `${id}@example.com`);
            },
            "status set by hand": (id) => prisma.lead.update({ where: { id }, data: { status: "CONTACTED" } }),
            "profile visited": (id) => run(id, visit, "COMPLETED"),
            "invitation not done yet": (id) => run(id, invite, "AWAITING_MANUAL_REVIEW"),
        };
        const answers = async (cases: typeof contacted) => Object.fromEntries(await Promise.all(Object.entries(cases).map(async ([name, arrange]) => {
            const lead = await team.lead("Software Engineer");
            await arrange(lead);
            return [name, await goes(lead)] as const;
        })));
        const all = (cases: typeof contacted, answer: string) => Object.fromEntries(Object.keys(cases).map((name) => [name, answer]));
        expect(await answers(contacted)).toEqual(all(contacted, "go"));
        expect(await answers(notContacted)).toEqual(all(notContacted, "LEAD_CHECK_WAITING"));
    }, 60_000);

    it("decides a group now and for later leads, without sending the audience back to be checked", async () => {
        const team = await newTeam();
        const first = [await team.lead("Sr. Manager", { pipelineState: "HOT", fullName: "Ravi" }), await team.lead("Sr. Manager")];
        const other = await team.lead("Software Engineer");
        await runLeadChecks();
        const before = await icpOf(team.icpId);
        await expect(report.leadCheckReport(team.id)).resolves.toMatchObject({
            groups: [{ icpId: team.icpId, audience: "Hospitals", verdict: "REVIEW", label: MANAGER, count: 2, engaged: 1 }, { verdict: "REJECT", label: ENGINEER, count: 1, engaged: 0 }],
            decided: [],
        });
        const listed = await report.leadCheckGroupLeads(team.id, { icpId: team.icpId, verdict: "REVIEW", label: MANAGER });
        expect(listed).toMatchObject({ total: 2, leads: [{ leadId: first[0], fullName: "Ravi", jobTitle: "Sr. Manager", stage: "HOT" }, { leadId: first[1], stage: "COLD" }] });

        await expect(team.decide({ verdict: "REVIEW" })).resolves.toEqual({ changed: 2, remembered: true });

        expect(await Promise.all([...first, other].map(goes))).toEqual(["go", "go", "LEAD_CHECK_HELD"]);
        const after = await icpOf(team.icpId);
        expect(after.updatedAt).toEqual(before.updatedAt);
        expect(after.leadDecisions).toEqual({ [MANAGER]: { decision: "PASS", byId: userId, at: expect.any(String) } });
        await expect(prisma.auditLog.count({ where: { orgId: team.id, action: "LEAD_CHECK_DECISION" } })).resolves.toBe(1);

        const later = await team.lead("Sr.  Manager");
        await runLeadChecks();
        const { at } = (after.leadDecisions as Record<string, { at: string }>)[MANAGER]!;
        expect(await check(later)).toEqual({ verdict: "REVIEW", label: MANAGER, decision: "PASS", decidedById: userId, decidedAt: new Date(at) });
        expect(await goes(later)).toBe("go");
        await expect(report.leadCheckReport(team.id)).resolves.toMatchObject({
            verdicts: [{ verdict: "PASS", count: 3 }, { verdict: "REJECT", count: 1 }],
            groups: [{ label: ENGINEER, count: 1 }],
            decided: [{ icpId: team.icpId, audience: "Hospitals", label: MANAGER, decision: "PASS", by: "Asha", count: 3, remembered: true }],
        });
    }, 60_000);

    it("keeps the answer for one lead when the lead or the audience is edited, until a person undoes it", async () => {
        const team = await newTeam();
        const lead = await team.lead("Sr. Manager");
        await runLeadChecks();
        await team.decide({ decision: "REJECT", leadIds: [lead] });
        await prisma.lead.update({ where: { id: lead }, data: { jobTitle: "Facility Head" } });
        await prisma.iCP.update({ where: { id: team.icpId }, data: { criteria: { buyerTitles: ["Facility Head", "Plant Head"] } } });
        await runLeadChecks();
        expect(await check(lead)).toMatchObject({ decision: "REJECT", label: MANAGER });
        expect(await goes(lead)).toBe("LEAD_CHECK_HELD");

        await expect(team.decide({ decision: null })).resolves.toEqual({ changed: 1, remembered: false });
        expect(await check(lead)).toMatchObject({ decision: null, decidedById: null, decidedAt: null });
        expect(await goes(lead)).toBe("LEAD_CHECK_WAITING");
        await runLeadChecks();
        expect(await goes(lead)).toBe("go");
    }, 60_000);

    it("keeps the answer for a group while its leads have the same reason, and asks the rules again when that changes", async () => {
        const team = await newTeam();
        const [same, other] = [await team.lead("Sr. Manager"), await team.lead("Sr. Manager")];
        await runLeadChecks();
        await team.decide({});
        await prisma.lead.update({ where: { id: same }, data: { company: "Acme" } });
        await prisma.lead.update({ where: { id: other }, data: { jobTitle: "Software Engineer" } });
        await runLeadChecks();
        expect(await Promise.all([same, other].map(goes))).toEqual(["go", "LEAD_CHECK_HELD"]);
        await expect(report.leadCheckReport(team.id)).resolves.toMatchObject({
            verdicts: [{ verdict: "PASS", count: 1 }, { verdict: "REJECT", count: 1 }],
            groups: [{ label: ENGINEER, count: 1 }],
            decided: [{ label: MANAGER, decision: "PASS", count: 1 }],
        });

        // Said no to a title, then added that title to the audience: the audience counts.
        await team.decide({ label: ENGINEER, decision: "REJECT" });
        await prisma.iCP.update({ where: { id: team.icpId }, data: { criteria: { buyerTitles: ["Facility Head", "Software Engineer"], geographies: ["India"] } } });
        await runLeadChecks();
        expect(await goes(other)).toBe("go");
    }, 60_000);

    it("forgets an undone answer for a lead that has another reason meanwhile, so it cannot come back with the old reason", async () => {
        const team = await newTeam();
        const [stays, moves] = [await team.lead("Sr. Manager"), await team.lead("Sr. Manager")];
        await runLeadChecks();
        await team.decide({});
        await prisma.lead.update({ where: { id: moves }, data: { jobTitle: "Software Engineer" } });
        await runLeadChecks();

        // One lead is shown with this answer, so one is reported.
        await expect(team.decide({ decision: null })).resolves.toMatchObject({ changed: 1 });
        await prisma.lead.update({ where: { id: moves }, data: { jobTitle: "Sr. Manager" } });
        await runLeadChecks();
        expect(await Promise.all([stays, moves].map(goes))).toEqual(["LEAD_CHECK_HELD", "LEAD_CHECK_HELD"]);
    }, 60_000);

    it("lists as many groups and leads as asked for", async () => {
        const team = await newTeam();
        for (const title of ["Sr. Manager", "Sr. Manager", "Software Engineer"]) await team.lead(title);
        await runLeadChecks();
        expect((await report.leadCheckReport(team.id, undefined, 1)).groups).toHaveLength(1);
        expect((await report.leadCheckReport(team.id, undefined, 2)).groups).toHaveLength(2);
        const group = { icpId: team.icpId, verdict: "REVIEW", label: MANAGER } as const;
        await expect(report.leadCheckGroupLeads(team.id, group, 1)).resolves.toMatchObject({ total: 2, leads: [{ jobTitle: "Sr. Manager" }] });
        expect((await report.leadCheckGroupLeads(team.id, group, 2)).leads).toHaveLength(2);
    }, 60_000);

    it("decides single leads without remembering, and a group decision leaves those alone", async () => {
        const team = await newTeam();
        const [one, two, three] = [await team.lead("Sr. Manager"), await team.lead("Sr. Manager"), await team.lead("Sr. Manager")];
        await runLeadChecks();
        await expect(team.decide({ decision: "REJECT", leadIds: [one] })).resolves.toEqual({ changed: 1, remembered: false });
        expect((await icpOf(team.icpId)).leadDecisions).toEqual({});
        await expect(team.decide({})).resolves.toEqual({ changed: 2, remembered: true });
        expect(await Promise.all([one, two, three].map(goes))).toEqual(["LEAD_CHECK_HELD", "go", "go"]);

        // Changing one's mind about one lead, and undoing only that one.
        await expect(team.decide({ leadIds: [one] })).resolves.toMatchObject({ changed: 1 });
        await expect(team.decide({ decision: null, leadIds: [two] })).resolves.toMatchObject({ changed: 1 });
        expect(await Promise.all([one, two, three].map(goes))).toEqual(["go", "LEAD_CHECK_HELD", "go"]);
        expect(Object.keys((await icpOf(team.icpId)).leadDecisions as object)).toEqual([MANAGER]);
    }, 60_000);

    it("gives a lead the remembered answer at the next sweep when the one that saved its verdict failed before that", async () => {
        const team = await newTeam();
        const first = await team.lead("Sr. Manager");
        await runLeadChecks();
        await team.decide({});
        const later = await team.lead("Sr. Manager");
        // The database takes the verdict and refuses the answer.
        await prisma.$executeRawUnsafe(`ALTER TABLE "LeadCheck" ADD CONSTRAINT "gate_db_test" CHECK ("leadId" <> '${later}' OR "decision" IS NULL) NOT VALID`);
        try {
            await expect(runLeadChecks()).rejects.toThrow("gate_db_test");
        } finally {
            await prisma.$executeRawUnsafe(`ALTER TABLE "LeadCheck" DROP CONSTRAINT "gate_db_test"`);
        }
        expect(await check(later)).toMatchObject({ verdict: "REVIEW", decision: null });

        await runLeadChecks();
        expect(await Promise.all([first, later].map(goes))).toEqual(["go", "go"]);

        // Not for a lead whose answer a person took back.
        await team.decide({ decision: null, leadIds: [later] });
        await runLeadChecks();
        expect(await goes(later)).toBe("LEAD_CHECK_HELD");
    }, 60_000);

    it("does not decide a lead of the group that was edited since, whose reason may be another now", async () => {
        const team = await newTeam();
        const [kept, edited] = [await team.lead("Sr. Manager"), await team.lead("Sr. Manager")];
        await runLeadChecks();
        await prisma.lead.update({ where: { id: edited }, data: { jobTitle: "Software Engineer" } });
        await expect(team.decide({})).resolves.toMatchObject({ changed: 1 });
        await runLeadChecks();
        expect(await Promise.all([kept, edited].map(goes))).toEqual(["go", "LEAD_CHECK_HELD"]);
        // Edited in a way that changes nothing: the remembered answer reaches it with the next sweep.
        const again = await team.lead("Sr. Manager");
        await team.decide({ decision: null });
        await runLeadChecks();
        await prisma.lead.update({ where: { id: again }, data: { fullName: "Ravi" } });
        await team.decide({});
        expect(await goes(again)).toBe("LEAD_CHECK_WAITING");
        await runLeadChecks();
        expect(await goes(again)).toBe("go");
    }, 60_000);

    it("keeps a decision made while the sweep was asking Jev about that lead", async () => {
        const team = await newTeam();
        const lead = await team.lead("Sr. Manager");
        await runLeadChecks();
        await prisma.lead.update({ where: { id: lead }, data: { jobTitle: "Facility Head" } });
        judgeLeadFit.mockImplementation(async () => {
            await team.decide({ decision: "REJECT", leadIds: [lead] });
            return { noSay: 0, outsideIndustry: 0, sellerOrCompetitor: 0 };
        });
        await runLeadChecks();
        expect(await check(lead)).toMatchObject({ verdict: "PASS", decision: "REJECT" });
        expect(await goes(lead)).toBe("LEAD_CHECK_HELD");
    }, 60_000);

    it("changes nothing of another team", async () => {
        const [mine, theirs] = [await newTeam(), await newTeam()];
        const lead = await theirs.lead("Sr. Manager");
        await runLeadChecks();
        for (const over of [{}, { leadIds: [lead] }, { decision: null }] as const) {
            await expect(mine.decide({ icpId: theirs.icpId, ...over } as never)).resolves.toEqual({ changed: 0, remembered: false });
        }
        await expect(mine.decide({ leadIds: [lead] })).resolves.toEqual({ changed: 0, remembered: false });
        expect(await check(lead)).toMatchObject({ decision: null });
        expect((await icpOf(theirs.icpId)).leadDecisions).toEqual({});
        await expect(report.leadCheckGroupLeads(mine.id, { icpId: theirs.icpId, verdict: "REVIEW", label: MANAGER })).resolves.toEqual({ total: 0, leads: [] });
        await expect(report.leadCheckReport(mine.id, theirs.icpId)).resolves.toMatchObject({ verdicts: [], groups: [], decided: [], notReady: [] });
    }, 60_000);

    it("remembers every one of many decisions made at the same time, up to 500 for an audience", async () => {
        const team = await newTeam();
        const labels = Array.from({ length: 20 }, (_, i) => `Wrong title: "Title ${i}"`);
        await expect(Promise.all(labels.map((label) => team.decide({ label, decision: "REJECT" })))).resolves.toEqual(labels.map(() => ({ changed: 0, remembered: true })));
        expect(Object.keys((await icpOf(team.icpId)).leadDecisions as object).sort()).toEqual([...labels].sort());

        const full = Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`Wrong title: "Title ${i}"`, { decision: "REJECT", byId: userId, at: new Date().toISOString() }]));
        await prisma.iCP.update({ where: { id: team.icpId }, data: { leadDecisions: full } });
        const lead = await team.lead("Sr. Manager");
        await runLeadChecks();
        await expect(team.decide({})).resolves.toEqual({ changed: 1, remembered: false });
        expect(await goes(lead)).toBe("go");
        await expect(team.decide({ label: labels[0]!, decision: "REJECT" })).resolves.toEqual({ changed: 0, remembered: true });
    }, 60_000);

    it("keeps the first of two different answers for a group, for its leads and for later ones", async () => {
        const team = await newTeam();
        const now = await team.lead("Sr. Manager");
        await runLeadChecks();

        const answers = await Promise.allSettled([team.decide({}), team.decide({ decision: "REJECT" })]);
        expect(answers.map((a) => a.status).sort()).toEqual(["fulfilled", "rejected"]);
        expect(answers.find((a) => a.status === "rejected")).toMatchObject({ reason: { statusCode: 409 } });

        // One who still sees the group on an old page.
        const first = answers[0]!.status === "fulfilled" ? "PASS" as const : "REJECT" as const;
        const other = first === "PASS" ? "REJECT" as const : "PASS" as const;
        await expect(team.decide({ decision: other })).rejects.toMatchObject({ statusCode: 409 });

        const later = await team.lead("Sr. Manager");
        await runLeadChecks();
        const decisions = await prisma.leadCheck.findMany({ where: { leadId: { in: [now, later] } }, select: { decision: true } });
        expect(decisions).toEqual([{ decision: first }, { decision: first }]);

        await team.decide({ decision: null });
        await expect(team.decide({ decision: other })).resolves.toEqual({ changed: 2, remembered: true });
    }, 60_000);

    it("makes only the held work of a passed lead due, jobs without a team too", async () => {
        const team = await newTeam();
        const [lead, other] = [await team.lead("Sr. Manager"), await team.lead("Software Engineer")];
        await runLeadChecks();
        const tomorrow = new Date(Date.now() + 24 * 3_600_000);
        const job = async (leadId: string, over: Record<string, unknown> = {}) => (await prisma.job.create({
            data: { type: "SEQUENCE_ACTION", status: "queued", error: "LEAD_CHECK", processAt: tomorrow, payload: { leadId, test: userId }, ...over },
        })).id;
        const jobs = { held: await job(lead), ofTeam: await job(lead, { type: "email_sending", teamId: team.id }), otherLead: await job(other), otherHold: await job(lead, { error: "GROWTH_CAP" }), done: await job(lead, { status: "succeeded" }) };
        const run = async (leadId: string, errorCode: string | null) => {
            const sequence = await prisma.campaignSequence.create({ data: { teamId: team.id, name: "Sequence" } });
            const step = await prisma.sequenceStep.create({ data: { teamId: team.id, sequenceId: sequence.id, stepOrder: 1 } });
            const enrollment = await prisma.sequenceEnrollment.create({ data: { teamId: team.id, sequenceId: sequence.id, leadId } });
            return (await prisma.sequenceStepRun.create({ data: { teamId: team.id, enrollmentId: enrollment.id, sequenceStepId: step.id, leadId, scheduledAt: tomorrow, errorCode } })).id;
        };
        const runs = { held: await run(lead, "LEAD_CHECK"), otherLead: await run(other, "LEAD_CHECK"), notHeld: await run(lead, null) };

        const start = Date.now();
        await team.decide({});

        // Compared with the clock, not only "changed": the server's own time zone must not shift it.
        const isDue = (at: Date) => at.getTime() >= start - 1000 && at.getTime() <= Date.now() + 1000;
        const dueJobs = Object.entries(jobs).map(async ([name, id]) => [name, isDue((await prisma.job.findUniqueOrThrow({ where: { id } })).processAt)] as const);
        expect(Object.fromEntries(await Promise.all(dueJobs))).toEqual({ held: true, ofTeam: true, otherLead: false, otherHold: false, done: false });
        const dueRuns = Object.entries(runs).map(async ([name, id]) => [name, isDue((await prisma.sequenceStepRun.findUniqueOrThrow({ where: { id } })).scheduledAt)] as const);
        expect(Object.fromEntries(await Promise.all(dueRuns))).toEqual({ held: true, otherLead: false, notHeld: false });
    }, 60_000);

    it("makes held work due when the sweep finds the lead is Pass, from the rules or from a remembered answer", async () => {
        const team = await newTeam();
        await team.decide({});
        const leads = { rules: await team.lead("Facility Head"), remembered: await team.lead("Sr. Manager"), held: await team.lead("Software Engineer") };
        const tomorrow = new Date(Date.now() + 24 * 3_600_000);
        for (const leadId of Object.values(leads)) await prisma.job.create({ data: { type: "email_sending", status: "queued", error: "LEAD_CHECK", processAt: tomorrow, payload: { leadId, test: userId } } });
        await runLeadChecks();
        const due = await prisma.job.findMany({ where: { payload: { path: ["test"], equals: userId }, processAt: { lt: tomorrow } }, select: { payload: true } });
        const dueLeads = due.map((job) => (job.payload as { leadId: string }).leadId);
        expect(dueLeads).toEqual(expect.arrayContaining([leads.rules, leads.remembered]));
        expect(dueLeads).not.toContain(leads.held);
    }, 60_000);
});
