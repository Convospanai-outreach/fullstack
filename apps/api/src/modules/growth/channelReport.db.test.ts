/**
 * The channel report against a real Postgres: what counts, when it counts and that nothing counts twice is all SQL,
 * which a mocked test can't check. Same guard as lead-check/leadGate.db.test.ts: it writes rows, so it runs only
 * against a throwaway loopback database (CI's API job).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { ChannelKey } from "./channels";
import type { ChannelReport } from "./channelReport";

const DISPOSABLE = ["/craftmyfunnel_api_ci", "/cmf_mcp_review"];
const target = (() => { try { return new URL(process.env["DATABASE_URL"] ?? ""); } catch { return null; } })();
const disposable = !!target && ["localhost", "127.0.0.1"].includes(target.hostname) && DISPOSABLE.includes(target.pathname);

const at = (value: string) => new Date(`${value}Z`);
const FROM = at("2026-12-01T00:00");
const TO = at("2026-12-08T00:00");
const NOW = at("2026-12-20T00:00");
const EMPTY = { leads: 0, contacted: 0, replied: 0, meetings: 0, won: 0, dealValue: 0, orderRevenue: [], rates: null };

/*
 * Worked by hand. Period: 1 Dec 00:00 to 8 Dec 00:00. Period before: 24 Nov 00:00 to 1 Dec 00:00.
 *
 * New leads in the period (17):              contacted  replied  meeting  won  value  own orders
 *   Landing pages  busy (landing_page)           1         1        1      1   1000   INR 500 + 250 + 150 (600 less 450 refunded), USD 20
 *                  drafts (mautic_form)          -         -        -      -          (one not paid)
 *                  late (landing_page)           -         -        -      -          everything happens at or after 8 Dec
 *   LinkedIn       note (chrome_extension)       1         -        -      -          the only inbound row is an internal note
 *                  not sent                      -         -        -      -          a reply was typed, but no send is recorded
 *                  marked, on lead page          2         -        -      -          two leads: outreach marked by a person, no message saved
 *                  answered (marks)             1         1        -      -          outreach and reply each marked twice
 *                  only captured                -         -        -      -          other marks; its outreach was marked on 8 Dec
 *   WhatsApp       wrote in                      -         1        -      -          our answer failed to send
 *                  answered                      1         -        -      1    250
 *   Checkout       buyer                         -         -        -      -          INR 499
 *   Imported       csv_import; empty + CSV row   -         -        -      -
 *   Other          billboard                     -         -        -      -   (500)  won with no date: listed apart
 *   Not recorded   empty; empty + manual row     1         1        -      -
 *   Total 3+6+2+1+2+1+2 = 17                     7         4        1      2   1250   INR 900 + 499 = 1399, USD 20
 * One more order of busy, INR 700, was refunded in full and adds nothing.
 * Other orders in the period: no lead INR 100 and INR 40 (60 less 20), a lead from the week before INR 50 = INR 190.
 *
 * New leads in the period before (3): 2 landing pages, 1 local search. One landing lead was emailed then; its reply came
 * in the later period, as did the local search lead's win, so neither counts. One order, INR 30.
 * Amounts below are in the smallest unit (paise, cents).
 */
describe.skipIf(!disposable)("the channel report with a real database", () => {
    let prisma: typeof import("@/lib/db")["prisma"];
    let getChannelReport: typeof import("./channelReport")["getChannelReport"];
    const teams: string[] = [];
    let teamA: Awaited<ReturnType<typeof newTeam>>;
    let teamB: Awaited<ReturnType<typeof newTeam>>;
    let report: ChannelReport;

    async function newTeam() {
        const id = `channels-db-${randomUUID()}`;
        await prisma.team.create({ data: { id, name: "Channel report test" } });
        teams.push(id);
        const campaign = await prisma.campaign.create({ data: { teamId: id, name: "Campaign" } });
        const product = await prisma.product.create({ data: { teamId: id, name: "Guide", priceAmount: 100, currency: "INR" } });
        const lead = async (source: string | null, createdAt: Date, over: Record<string, unknown> = {}) =>
            (await prisma.lead.create({ data: { teamId: id, source, createdAt, ...over } })).id;
        const email = async (leadId: string, status: string, createdAt: Date, over: { repliedAt?: Date; sentAt?: Date } = {}) => {
            const { sentAt, ...rest } = over;
            const row = await prisma.email.create({ data: { leadId, campaignId: campaign.id, subject: "Hi", body: "Hi", status, createdAt, ...rest } });
            if (sentAt) await prisma.emailEvent.create({ data: { teamId: id, emailId: row.id, leadId, type: "SENT", createdAt: sentAt } });
        };
        const message = (leadId: string, direction: string, createdAt: Date, over: { status?: string; platform?: string } = {}) =>
            prisma.message.create({ data: { leadId, content: "Hi", direction, platform: "LINKEDIN", createdAt, ...over } });
        const whatsApp = (leadId: string, direction: string, status: string, createdAt: Date, providerTimestamp?: Date) =>
            prisma.whatsAppMessage.create({ data: { leadId, teamId: id, body: "Hi", direction, status, createdAt, ...(providerTimestamp ? { providerTimestamp } : {}) } });
        const meeting = (leadId: string, createdAt: Date) =>
            prisma.meeting.create({ data: { teamId: id, leadId, title: "Call", startTime: at("2026-12-15T10:00"), endTime: at("2026-12-15T11:00"), createdAt } });
        const order = (leadId: string | null, amount: number, currency: string, createdAt: Date, status = "CAPTURED", refundedAmount = 0) =>
            prisma.order.create({ data: { teamId: id, productId: product.id, gateway: "RAZORPAY", leadId, amount, currency, createdAt, status, refundedAmount } });
        const activity = (leadId: string, type: string, createdAt: Date) =>
            prisma.leadActivity.create({ data: { leadId, channel: type.split("_")[0]!, type, title: type, createdAt } });
        const dataSource = (leadId: string, source: string, field = "email") =>
            prisma.leadDataSource.create({ data: { leadId, field, source, value: "x" } });
        return { id, lead, email, message, whatsApp, meeting, order, activity, dataSource };
    }

    const row = (key: ChannelKey, of = report) => of.channels.find((channel) => channel.key === key)!;

    beforeAll(async () => {
        ({ prisma } = await import("@/lib/db"));
        ({ getChannelReport } = await import("./channelReport"));
        const a = teamA = await newTeam();
        const b = teamB = await newTeam();

        // Landing pages: several of everything on one lead, which must count once and add no amount twice.
        const busy = await a.lead("landing_page", at("2026-12-02T09:00"), { status: "WON", pipelineState: "CLOSED_WON", wonAt: at("2026-12-05T09:00"), value: 1000 });
        await a.email(busy, "sent", at("2026-12-02T10:00"), { sentAt: at("2026-12-02T10:00") });
        await a.email(busy, "replied", at("2026-12-03T10:00"), { sentAt: at("2026-12-03T10:00"), repliedAt: at("2026-12-03T12:00") });
        for (const hour of [12, 13, 14, 15, 16]) await a.message(busy, "INBOUND", at(`2026-12-03T${hour}:00`), { platform: "EMAIL" });
        await a.meeting(busy, at("2026-12-04T09:00"));
        await a.meeting(busy, at("2026-12-04T10:00"));
        await a.order(busy, 50_000, "INR", at("2026-12-05T10:00"));
        await a.order(busy, 25_000, "INR", at("2026-12-06T10:00"));
        await a.order(busy, 2_000, "USD", at("2026-12-06T11:00"));
        await a.order(busy, 60_000, "INR", at("2026-12-06T12:00"), "CAPTURED", 45_000);
        await a.order(busy, 70_000, "INR", at("2026-12-06T13:00"), "REFUNDED", 70_000);

        // Nothing here ever went out, and nothing was paid.
        const drafts = await a.lead("mautic_form", at("2026-12-02T09:00"));
        for (const status of ["draft", "draft_ready", "queued", "failed"]) await a.email(drafts, status, at("2026-12-02T10:00"));
        await a.message(drafts, "OUTBOUND", at("2026-12-02T10:00"), { status: "draft" });
        await a.order(drafts, 99_900, "INR", at("2026-12-02T11:00"), "PENDING");

        // Created in the first instant of the period; everything after that happens once it has ended.
        const late = await a.lead("landing_page", FROM, { status: "WON", wonAt: TO, value: 7000 });
        await a.email(late, "replied", at("2026-12-07T10:00"), { sentAt: at("2026-12-09T10:00"), repliedAt: at("2026-12-10T10:00") });
        await a.message(late, "INBOUND", TO);
        await a.meeting(late, TO);
        await a.order(late, 80_000, "INR", TO);

        const note = await a.lead("chrome_extension", at("2026-12-03T09:00"));
        await a.message(note, "OUTBOUND", at("2026-12-03T10:00"), { status: "sent" });
        await a.message(note, "INBOUND", at("2026-12-03T11:00"), { platform: "INTERNAL_NOTE" });

        // The inbox reply route saves an outbound message before anything is sent, with no status, so it reads "received".
        await a.message(await a.lead("chrome_extension", at("2026-12-03T09:00")), "OUTBOUND", at("2026-12-03T10:00"));

        // LinkedIn outreach and replies that a person marked, in the extension or on the lead page.
        await a.activity(await a.lead("chrome_extension", at("2026-12-03T09:00")), "LINKEDIN_OUTREACH_DONE", at("2026-12-03T10:00"));
        await a.activity(await a.lead("chrome_extension", at("2026-12-03T09:00")), "LINKEDIN_CONTACTED", at("2026-12-03T10:00"));
        const marked = await a.lead("chrome_extension", at("2026-12-03T09:00"));
        for (const day of ["04", "06"]) {
            await a.activity(marked, "LINKEDIN_OUTREACH_DONE", at(`2026-12-${day}T10:00`));
            await a.activity(marked, "LINKEDIN_REPLIED", at(`2026-12-${day}T11:00`));
        }
        const captured = await a.lead("chrome_extension", at("2026-12-03T09:00"));
        for (const type of ["LINKEDIN_PROFILE_CAPTURED", "LINKEDIN_OPT_OUT", "CALL_CONTACTED", "CALL_REPLIED"]) await a.activity(captured, type, at("2026-12-03T10:00"));
        await a.activity(captured, "LINKEDIN_OUTREACH_DONE", TO);
        await a.activity(captured, "LINKEDIN_REPLIED", TO);

        // WhatsApp stamps a message before the webhook has created the lead.
        const wroteIn = await a.lead("WHATSAPP_INBOUND", at("2026-12-03T09:00"));
        await a.whatsApp(wroteIn, "INBOUND", "received", at("2026-12-03T09:00:01"), at("2026-12-03T08:59:57"));
        await a.whatsApp(wroteIn, "OUTBOUND", "failed", at("2026-12-03T10:00"));
        const answered = await a.lead("WHATSAPP_INBOUND", at("2026-12-03T09:00"), { status: "CLOSED_WON", wonAt: at("2026-12-06T09:00"), value: 250 });
        await a.whatsApp(answered, "OUTBOUND", "delivered", at("2026-12-03T10:00"));

        // The lead is made from the payment, so its own order started before it existed.
        const buyer = await a.lead("checkout", at("2026-12-04T09:05"));
        await a.order(buyer, 49_900, "INR", at("2026-12-04T09:00"));

        await a.lead("csv_import", at("2026-12-04T09:00"));
        const csvWithEmail = await a.lead(null, at("2026-12-04T09:00"));
        await a.dataSource(csvWithEmail, "CSV_IMPORT");
        await a.dataSource(csvWithEmail, "CSV_IMPORT", "company");

        await a.lead("billboard", at("2026-12-04T09:00"), { status: "WON", pipelineState: "CLOSED_WON", value: 500 });

        const byHand = await a.lead(null, at("2026-12-04T09:00"));
        await a.email(byHand, "replied", at("2026-12-04T10:00"), { repliedAt: at("2026-12-04T12:00") });
        const byHandWithRecord = await a.lead("", at("2026-12-04T09:00"));
        await a.dataSource(byHandWithRecord, "MANUAL");

        // The period before.
        const earlier = await a.lead("landing_page", at("2026-11-25T09:00"));
        await a.email(earlier, "replied", at("2026-11-25T10:00"), { sentAt: at("2026-11-25T10:00"), repliedAt: at("2026-12-02T10:00") });
        await a.order(earlier, 3_000, "INR", at("2026-11-26T10:00"));
        await a.lead("mautic_form", at("2026-11-25T09:00"));
        await a.lead("osm", at("2026-11-25T09:00"), { status: "WON", wonAt: at("2026-12-02T09:00"), value: 9000 });

        // Paid in the period, but not by one of its new leads. Products save the currency as typed.
        await a.order(null, 10_000, "inr", at("2026-12-05T10:00"));
        await a.order(earlier, 5_000, "INR", at("2026-12-05T10:00"));
        await a.order(null, 6_000, "INR", at("2026-12-05T11:00"), "CAPTURED", 2_000);

        const other = await b.lead("landing_page", at("2026-12-02T09:00"), { status: "WON", wonAt: at("2026-12-03T09:00"), value: 123 });
        await b.email(other, "sent", at("2026-12-02T10:00"), { sentAt: at("2026-12-02T10:00") });
        await b.message(other, "INBOUND", at("2026-12-02T11:00"));
        await b.meeting(other, at("2026-12-02T12:00"));
        await b.order(other, 777, "EUR", at("2026-12-02T12:00"));
        await b.order(null, 888, "EUR", at("2026-12-02T12:00"));

        report = await getChannelReport(a.id, { from: FROM, to: TO }, NOW);
    }, 60_000);

    afterAll(async () => {
        if (!prisma) return;
        const where = { teamId: { in: teams } };
        await prisma.order.deleteMany({ where });
        await prisma.product.deleteMany({ where });
        await prisma.meeting.deleteMany({ where });
        await prisma.whatsAppMessage.deleteMany({ where: { lead: where } });
        await prisma.leadDataSource.deleteMany({ where: { lead: where } });
        await prisma.leadActivity.deleteMany({ where: { lead: where } });
        await prisma.emailEvent.deleteMany({ where });
        await prisma.email.deleteMany({ where: { campaign: where } });
        await prisma.lead.deleteMany({ where });
        await prisma.campaign.deleteMany({ where });
        await prisma.team.deleteMany({ where: { id: { in: teams } } });
    }, 60_000);

    it("returns both date ranges it used", () => {
        expect(report.period).toEqual({ from: FROM, to: TO });
        expect(report.previousPeriod).toEqual({ from: at("2026-11-24T00:00"), to: FROM });
    });

    it("gives the hand-worked numbers for each channel", () => {
        expect(row("landing_pages").current).toEqual({
            ...EMPTY, leads: 3, contacted: 1, replied: 1, meetings: 1, won: 1, dealValue: 1000,
            orderRevenue: [{ currency: "INR", amount: 90_000 }, { currency: "USD", amount: 2_000 }],
        });
        expect(row("linkedin").current).toEqual({ ...EMPTY, leads: 6, contacted: 4, replied: 1 });
        expect(row("whatsapp").current).toEqual({ ...EMPTY, leads: 2, contacted: 1, replied: 1, won: 1, dealValue: 250 });
        expect(row("checkout").current).toEqual({ ...EMPTY, leads: 1, orderRevenue: [{ currency: "INR", amount: 49_900 }] });
        expect(row("imported").current).toEqual({ ...EMPTY, leads: 2 });
        expect(row("other").current).toEqual({ ...EMPTY, leads: 1 });
        expect(row("not_recorded").current).toEqual({ ...EMPTY, leads: 2, contacted: 1, replied: 1 });
        for (const key of ["meta_ads", "meta_messages", "netjana", "local_search"] as const) expect(row(key).current).toEqual(EMPTY);
    });

    it("adds up to the team's leads for the period, with each currency kept apart", async () => {
        expect(report.totals.current).toEqual({
            ...EMPTY, leads: 17, contacted: 7, replied: 4, meetings: 1, won: 2, dealValue: 1250,
            orderRevenue: [{ currency: "INR", amount: 139_900 }, { currency: "USD", amount: 2_000 }],
        });
        expect(report.channels.reduce((sum, channel) => sum + channel.current.leads, 0)).toBe(17);
        expect(await prisma.lead.count({ where: { teamId: teamA.id, createdAt: { gte: FROM, lt: TO } } })).toBe(17);
    });

    it("lists a win with no date apart, and orders from anyone else apart", () => {
        expect(report.undatedWins).toEqual({ current: 1, previous: 0 });
        expect(report.otherOrderRevenue).toEqual({ current: [{ currency: "INR", amount: 19_000 }], previous: [] });
    });

    it("stops the period before at its own end", () => {
        expect(row("landing_pages").previous).toEqual({ ...EMPTY, leads: 2, contacted: 1, orderRevenue: [{ currency: "INR", amount: 3_000 }] });
        expect(row("local_search").previous).toEqual({ ...EMPTY, leads: 1 });
        expect(report.totals.previous).toEqual({ ...EMPTY, leads: 3, contacted: 1, orderRevenue: [{ currency: "INR", amount: 3_000 }] });
    });

    it("shows another team only its own numbers", async () => {
        const other = await getChannelReport(teamB.id, { from: FROM, to: TO }, NOW);
        const numbers = { ...EMPTY, leads: 1, contacted: 1, replied: 1, meetings: 1, won: 1, dealValue: 123, orderRevenue: [{ currency: "EUR", amount: 777 }] };
        expect(other.totals.current).toEqual(numbers);
        expect(row("landing_pages", other).current).toEqual(numbers);
        expect(other.totals.previous).toEqual(EMPTY);
        expect(other.otherOrderRevenue).toEqual({ current: [{ currency: "EUR", amount: 888 }], previous: [] });
    });

    it("can be sent as JSON", () => {
        expect(JSON.parse(JSON.stringify(report)).totals.current.dealValue).toBe(1250);
    });
});
