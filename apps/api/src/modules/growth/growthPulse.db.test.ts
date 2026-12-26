/**
 * The Growth Pulse counts against a real Postgres. Same guard as channelReport.db.test.ts: it writes rows, so it runs
 * only against a throwaway loopback database (CI's API job).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { fourWeeksBefore, lastWeek, parseWeek, thisWeekSoFar } from "./period";

const DISPOSABLE = ["/craftmyfunnel_api_ci", "/cmf_mcp_review"];
const target = (() => { try { return new URL(process.env["DATABASE_URL"] ?? ""); } catch { return null; } })();
const disposable = !!target && ["localhost", "127.0.0.1"].includes(target.hostname) && DISPOSABLE.includes(target.pathname);

/** A time on the India clock. */
const at = (value: string) => new Date(`${value}+05:30`);
const NOW = at("2026-12-24T14:15");

/*
 * Worked by hand. NOW is Thursday 24 Dec 2026, 14:15 in India. The week shown is Mon 14 to Sun 20 Dec, against 7 to 13 Dec.
 *
 * New leads of the week (each step counts a lead that got at least this far):
 *   touched   emailed                                             contacted
 *   wroteIn   only an inbound WhatsApp                             contacted, replied     (a later step fills the earlier ones)
 *   booked    only a meeting                                       ... and meeting
 *   closed    only a win on Sunday 23:59                           ... and won
 *   late      emailed, replied, met and won after Sunday           none, but contacted by now
 *   first     created Monday 00:00                                 none: not contacted
 *   last      created Sunday 23:59:59                              none: not contacted
 *   and leads that must not be contacted, or were reached some other way: see `leaveOut`
 * Not new that week: `before` (Sunday 13 Dec 23:59:59) and `after` (Monday 21 Dec 00:00).
 */
describe.skipIf(!disposable)("the Growth Pulse counts with a real database", () => {
    let prisma: typeof import("@/lib/db")["prisma"];
    let getPulseFacts: typeof import("./growthPulse")["getPulseFacts"];
    const teams: string[] = [];
    let teamA: Awaited<ReturnType<typeof newTeam>>;
    let teamB: Awaited<ReturnType<typeof newTeam>>;
    let facts: NonNullable<Awaited<ReturnType<typeof getPulseFacts>>>;
    let left = 0;

    async function newTeam(monthlyMeetingGoal: number | null = null) {
        const id = `pulse-db-${randomUUID()}`;
        await prisma.team.create({ data: { id, name: "Growth Pulse test", monthlyMeetingGoal } });
        teams.push(id);
        const icp = await prisma.iCP.create({ data: { teamId: id, name: "Audience", criteria: {} } });
        const campaign = await prisma.campaign.create({ data: { teamId: id, name: "Campaign", icpId: icp.id } });
        const lead = async (createdAt: Date, over: Record<string, unknown> = {}) =>
            (await prisma.lead.create({ data: { teamId: id, source: "landing_page", createdAt, ...over } })).id;
        const email = (leadId: string, createdAt: Date, repliedAt?: Date) =>
            prisma.email.create({ data: { leadId, campaignId: campaign.id, subject: "Hi", body: "Hi", status: "sent", createdAt, repliedAt: repliedAt ?? null } });
        const message = (leadId: string, createdAt: Date, over: Record<string, unknown> = {}) =>
            prisma.message.create({ data: { leadId, content: "Hi", direction: "INBOUND", platform: "EMAIL", createdAt, ...over } });
        const whatsApp = (leadId: string, createdAt: Date, over: Record<string, unknown> = {}) =>
            prisma.whatsAppMessage.create({ data: { leadId, teamId: id, body: "Hi", direction: "INBOUND", status: "received", createdAt, ...over } });
        const meeting = (leadId: string | null, createdAt: Date) =>
            prisma.meeting.create({ data: { teamId: id, leadId, title: "Call", startTime: at("2026-12-30T10:00"), endTime: at("2026-12-30T11:00"), createdAt } });
        const activity = (leadId: string, type: string, createdAt: Date) =>
            prisma.leadActivity.create({ data: { leadId, channel: type.split("_")[0]!, type, title: type, createdAt } });
        const consent = (leadId: string, status: "GRANTED" | "REVOKED", grantedAt: Date, purpose = "Marketing") =>
            prisma.consentLedger.create({ data: { leadId, teamId: id, channel: "WHATSAPP", purpose, status, grantedAt } });
        const suppress = (value: string, leadId: string | null = null) =>
            prisma.suppressionEntry.create({ data: { teamId: id, email: value, leadId } });
        const check = (leadId: string, over: Record<string, unknown>) => prisma.leadCheck.create({
            data: {
                teamId: id, leadId, icpId: icp.id, verdict: "REVIEW", reason: "x", label: "x", known: 1, specified: 1, facts: {}, inputKey: "1:x",
                leadUpdatedAt: NOW, icpUpdatedAt: NOW, checkedAt: NOW, ...over,
            },
        });
        return { id, campaign, lead, email, message, whatsApp, meeting, activity, consent, suppress, check };
    }

    beforeAll(async () => {
        ({ prisma } = await import("@/lib/db"));
        ({ getPulseFacts } = await import("./growthPulse"));
        const a = teamA = await newTeam(31);
        const b = teamB = await newTeam();
        const tuesday = at("2026-12-15T10:00");
        const wednesday = at("2026-12-16T10:00");

        const touched = await a.lead(tuesday, { source: null });
        await a.email(touched, wednesday);
        const wroteIn = await a.lead(tuesday, { source: "WHATSAPP_INBOUND" });
        await a.whatsApp(wroteIn, tuesday);
        await a.whatsApp(wroteIn, wednesday);
        const booked = await a.lead(tuesday, { source: "chrome_extension" });
        await a.meeting(booked, wednesday);
        await a.lead(tuesday, { status: "WON", pipelineState: "CLOSED_WON", wonAt: at("2026-12-20T23:59") });
        const late = await a.lead(tuesday, { status: "WON", wonAt: at("2026-12-21T00:00") });
        await a.email(late, at("2026-12-21T00:00"), at("2026-12-21T09:00"));
        await a.meeting(late, at("2026-12-21T00:00"));
        await a.lead(at("2026-12-14T00:00"));
        await a.lead(at("2026-12-20T23:59:59"));

        // New leads of the week that nobody should be told to contact.
        const leaveOut = async (over: Record<string, unknown> = {}) => { left += 1; return a.lead(tuesday, over); };
        for (const status of ["LOST", "CLOSED_LOST", "CONVERTED", "DNC", "do_not_contact", "OPT_OUT", "Unsubscribed", "BOUNCED", "STOPPED"]) await leaveOut({ status });
        for (const pipelineState of ["CLOSED_LOST", "UNSUBSCRIBED", "BOUNCED"]) await leaveOut({ pipelineState });
        await leaveOut({ status: "WON" }); // no win date
        await leaveOut({ email: " Blocked@Example.com" });
        await a.suppress("blocked@example.com");
        await a.suppress("someone-else@example.com", await leaveOut({ email: "changed@example.com" }));
        await a.consent(await leaveOut(), "REVOKED", tuesday);
        await a.activity(await leaveOut(), "LINKEDIN_OPT_OUT", wednesday);
        await a.check(await leaveOut({ campaignId: a.campaign.id }), { decision: "REJECT" });
        await a.check(await leaveOut({ campaignId: a.campaign.id }), { decision: "REJECT", decidedLabel: "x" });
        // Reached in a way the contacted rule does not count, or only after the week ended.
        for (const type of ["CALL_CONTACTED", "CALL_REPLIED", "WHATSAPP_CONTACTED"]) await a.activity(await leaveOut(), type, wednesday);
        await a.message(await leaveOut(), at("2026-12-22T10:00"), { isRead: true });
        await a.message(await leaveOut(), at("2026-12-22T10:00"), { direction: "OUTBOUND", status: "sent" });
        await a.meeting(await leaveOut(), at("2026-12-22T10:00"));

        // These two look blocked but are not: consent was given again, and the rejection was about a reason the lead no longer has.
        const again = await a.lead(tuesday);
        await a.consent(again, "REVOKED", tuesday);
        await a.consent(again, "GRANTED", wednesday);
        await a.consent(again, "REVOKED", at("2026-12-17T10:00"), "INBOUND_REPLY");
        await a.check(await a.lead(tuesday, { campaignId: a.campaign.id }), { decision: "REJECT", decidedLabel: "an older reason" });

        // The week before, and leads from long ago whose events fall in the week.
        const before = await a.lead(at("2026-12-13T23:59:59"), { status: "WON", wonAt: at("2026-12-14T00:00") });
        await a.message(before, at("2026-12-13T23:59:59"), { isRead: true });
        await a.message(before, at("2026-12-14T00:00"), { isRead: true });
        const old = await a.lead(at("2026-06-01T10:00"), { status: "CLOSED_WON" });
        for (const hour of [10, 11, 12]) await a.message(old, at(`2026-12-16T${hour}:00`), { isRead: hour < 12 });
        await a.message(old, at("2026-12-17T10:00"), { platform: "INTERNAL_NOTE" });
        await a.message(old, at("2026-12-24T10:00"));
        await a.whatsApp(old, at("2026-12-23T10:00"));
        await a.whatsApp(old, at("2026-12-24T10:00"));
        await a.meeting(null, at("2026-12-20T23:59:59"));
        await a.meeting(old, at("2026-12-13T10:00"));
        await a.lead(at("2026-12-21T00:00"));

        // The four weeks before: one lead in each, plus one just outside.
        for (const [day, met] of [["2026-11-16", true], ["2026-11-29", true], ["2026-12-02", false]] as const) {
            const lead = await a.lead(at(`${day}T10:00`));
            await a.email(lead, at(`${day}T11:00`));
            // The second one's meeting was booked the next Monday, after its own week.
            if (met) await a.meeting(lead, at(day === "2026-11-29" ? "2026-11-30T00:00" : `${day}T12:00`));
        }
        await a.lead(at("2026-11-15T23:59:59"));

        // Another team, with the same address blocked and everything waiting.
        const other = await b.lead(tuesday, { email: "blocked@example.com" });
        await b.lead(tuesday);
        await b.message(other, wednesday);
        await b.whatsApp(other, wednesday);
        await b.meeting(other, wednesday);
        await b.activity(other, "CALL_CONTACTED", wednesday);
        await b.suppress("free@example.com");

        facts = (await getPulseFacts(a.id, lastWeek(NOW), NOW))!;
    }, 60_000);

    afterAll(async () => {
        if (!prisma) return;
        const where = { teamId: { in: teams } };
        await prisma.meeting.deleteMany({ where });
        await prisma.consentLedger.deleteMany({ where });
        await prisma.suppressionEntry.deleteMany({ where });
        await prisma.leadCheck.deleteMany({ where });
        await prisma.whatsAppMessage.deleteMany({ where: { lead: where } });
        await prisma.leadActivity.deleteMany({ where: { lead: where } });
        await prisma.email.deleteMany({ where: { campaign: where } });
        await prisma.lead.deleteMany({ where });
        await prisma.campaign.deleteMany({ where });
        await prisma.iCP.deleteMany({ where });
        await prisma.team.deleteMany({ where: { id: { in: teams } } });
    }, 60_000);

    it("counts what happened in the week, whoever the lead is, with the week's edges in India time", () => {
        expect(facts.numbers.current).toEqual({
            leads: 9 + left, // the seven above and the two that only look blocked
            replies: 3, // wroteIn, before (Monday 00:00) and old, once each; not the internal note
            meetings: 2, // booked, and one with no lead
            won: 2, // closed, and before (Monday 00:00)
        });
        // Leads of 7 to 13 Dec: before. Its message on Sunday 23:59:59, and old's meeting on Sunday.
        expect(facts.numbers.previous).toEqual({ leads: 1, replies: 1, meetings: 1, won: 0 });
    });

    it("counts the week's new leads step by step, a later step filling the earlier ones", () => {
        expect(facts.steps.current).toEqual({ leads: 9 + left, contacted: 4, replied: 3, meetings: 2, won: 1 });
    });

    it("adds up the four weeks before, each followed only to its own end", () => {
        expect(fourWeeksBefore(lastWeek(NOW)).at(-1)!.from).toEqual(at("2026-11-16T00:00"));
        // The three leads above and `before`, whose reply on its last second counts and whose win on Monday does not.
        expect(facts.steps.usual).toEqual({ leads: 4, contacted: 4, replied: 2, meetings: 1, won: 0 });
    });

    it("finds the new leads nobody has contacted by now, without those who must not be contacted", () => {
        expect(facts.notContacted).toBe(4); // first, last, and the two that only look blocked
    });

    it("counts the cold leads from before the week that nobody has contacted, of this team only", async () => {
        expect(facts.rightNow).toMatchObject({ olderNotContacted: 1, needsMailbox: false }); // the one of 15 Nov
        // Seen from this week so far, last week's four are older too.
        expect((await getPulseFacts(teamA.id, thisWeekSoFar(NOW), NOW))!.rightNow!.olderNotContacted).toBe(5);

        const past = at("2026-10-01T10:00");
        const added = [await teamA.lead(past, { pipelineState: "HOT" }), await teamA.lead(past, { status: "DNC" }), await teamA.lead(past)];
        expect((await getPulseFacts(teamA.id, lastWeek(NOW), NOW))!.rightNow!.olderNotContacted).toBe(2); // only the cold one that may be contacted
        await prisma.lead.deleteMany({ where: { id: { in: added } } });
    });

    it("needs a mailbox only while none is connected and no lead of any age was contacted lately", async () => {
        const c = await newTeam();
        const old = await c.lead(at("2026-06-01T10:00"));
        const needs = async () => (await getPulseFacts(c.id, lastWeek(NOW), NOW))!.rightNow!.needsMailbox;
        const mailbox = (teamId: string, status: string) => prisma.connectedMailbox.create({ data: { teamId, status, email: `${randomUUID()}@example.com` } });
        await c.email(old, at("2026-11-15T23:59:59")); // a second too early
        // Another team's mailbox and a disconnected one do not count.
        const boxes = [await mailbox(c.id, "DISCONNECTED"), await mailbox(teamB.id, "CONNECTED")];
        expect(await needs()).toBe(true);
        // A lead of months ago, reached by LinkedIn, WhatsApp or phone.
        for (const type of ["LINKEDIN_OUTREACH_DONE", "CALL_CONTACTED"]) {
            const { id } = await c.activity(old, type, at("2026-12-23T10:00"));
            expect(await needs(), type).toBe(false);
            await prisma.leadActivity.delete({ where: { id } });
        }
        const { id } = await c.whatsApp(old, at("2026-11-16T00:00"), { direction: "OUTBOUND", status: "sent" });
        expect(await needs()).toBe(false);
        await prisma.whatsAppMessage.delete({ where: { id } });
        expect(await needs()).toBe(true);
        boxes.push(await mailbox(c.id, "CONNECTED"));
        expect(await needs()).toBe(false);
        await prisma.connectedMailbox.deleteMany({ where: { id: { in: boxes.map((box) => box.id) } } });
    });

    it("reads what is waiting right now: unread for over a day, without internal notes", () => {
        // On WhatsApp: two from wroteIn and yesterday's from old.
        expect(facts.rightNow).toMatchObject({ repliesWaiting: 1, whatsAppWaiting: 3, meetingGoal: { goal: 31, booked: 5 } });
        // 31 a month is one a day, so 24 by now.
        expect(facts.rightNow!.meetingGoal.pace).toMatchObject({ behindBy: 19 });
    });

    it("says what is missing from the week", () => {
        expect(facts.missing).toEqual({ undatedWins: 2, callsLogged: 2 });
    });

    it("counts the week's replies that get a label, and every week since the first lead", () => {
        // Messages, not leads: `before` on Monday 00:00 and three from `old`. No WhatsApp, no internal note. None has a label.
        expect(facts.replyMood[0]).toMatchObject({ counts: { interested: 0, notRead: 4 }, total: 4, away: 0, rates: null });
        expect(facts.replyMood.map(({ total }) => total)).toEqual([4, 1, 0, 0, 0, 0, 0, 0]);
    });

    it("leaves out what is about now when an older week is shown, and follows this week only so far", async () => {
        const older = (await getPulseFacts(teamA.id, parseWeek("2026-12-13", NOW)!, NOW))!;
        expect(older.rightNow).toBeNull();
        expect(older.numbers.current).toEqual(facts.numbers.previous);
        const soFar = (await getPulseFacts(teamA.id, thisWeekSoFar(NOW), NOW))!;
        expect(soFar.rightNow).not.toBeNull();
        expect(soFar.numbers.current.leads).toBe(1);
        // Up to Thursday 17 Dec 14:15: not `last`, created on Sunday.
        expect(soFar.numbers.previous.leads).toBe(8 + left);
        expect(soFar.steps.usual.leads).toBe(8 + left + 1); // and the one of 2 Dec; the others came after Thursday 14:15
    });

    it("shows another team only its own numbers", async () => {
        const other = (await getPulseFacts(teamB.id, lastWeek(NOW), NOW))!;
        expect(other.numbers).toEqual({ current: { leads: 2, replies: 1, meetings: 1, won: 0 }, previous: { leads: 0, replies: 0, meetings: 0, won: 0 } });
        expect(other.steps.current).toEqual({ leads: 2, contacted: 1, replied: 1, meetings: 1, won: 0 });
        expect(other.steps.usual.leads).toBe(0);
        expect(other.notContacted).toBe(1);
        expect(other.rightNow).toMatchObject({ repliesWaiting: 1, whatsAppWaiting: 1, meetingGoal: { goal: null, booked: 1, pace: null } });
        expect(other.missing).toEqual({ undatedWins: 0, callsLogged: 1 });
        expect(other.channels.find((channel) => channel.key === "landing_pages")!.current.leads).toBe(2);
    });

    it("another team's do-not-contact list does not hide this team's lead", async () => {
        const id = await teamA.lead(at("2026-12-15T10:00"), { email: "free@example.com" });
        expect((await getPulseFacts(teamA.id, lastWeek(NOW), NOW))!.notContacted).toBe(5);
        await prisma.lead.delete({ where: { id } });
    });

    it("has nothing to say about a team that never had a lead", async () => {
        const empty = await newTeam();
        expect(await getPulseFacts(empty.id, lastWeek(NOW), NOW)).toBeNull();
    });
});
