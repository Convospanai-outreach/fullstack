/**
 * Closed and stalled deals against a real Postgres. Same guard as growthPulse.db.test.ts: it writes rows, so it runs only
 * against a throwaway loopback database (CI's API job).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Deals } from "./deals";
import { lastWeek, thisWeekSoFar } from "./period";

const DISPOSABLE = ["/craftmyfunnel_api_ci", "/cmf_mcp_review"];
const target = (() => { try { return new URL(process.env["DATABASE_URL"] ?? ""); } catch { return null; } })();
const disposable = !!target && ["localhost", "127.0.0.1"].includes(target.hostname) && DISPOSABLE.includes(target.pathname);

/** A time on the India clock. */
const at = (value: string) => new Date(`${value}+05:30`);
const NOW = at("2026-12-24T14:15");
const LONG_AGO = at("2026-01-01T00:00");
const daysAgo = (days: number, ms = 0) => new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000 + ms);

type Over = Record<string, unknown>;

// NOW is Thursday 24 Dec 2026, 14:15 in India. Each test has its own team. The week shown is Mon 14 to Sun 20 Dec, so the 13
// weeks run from Mon 21 Sep to Sun 20 Dec, unless a test says otherwise.
describe.skipIf(!disposable)("deals with a real database", () => {
    let prisma: typeof import("@/lib/db")["prisma"];
    let getDeals: typeof import("./deals")["getDeals"];
    let moveLeadStage: typeof import("@/modules/lead-stage/leadStage")["moveLeadStage"];
    const teams: string[] = [];

    async function newTeam() {
        const id = `deals-db-${randomUUID()}`;
        await prisma.team.create({ data: { id, name: "Deals test" } });
        teams.push(id);
        const campaign = await prisma.campaign.create({ data: { teamId: id, name: "Campaign" } });
        const lead = async (over: Over = {}) => (await prisma.lead.create({ data: { teamId: id, createdAt: LONG_AGO, ...over } })).id;
        /** A deal in Hot since 20 days, last touched before that. */
        const quiet = (over: Over = {}) => lead({ pipelineState: "HOT", hotAt: LONG_AGO, pipelineStateChangedAt: daysAgo(20), ...over });
        const meeting = (leadId: string, startTime: Date, createdAt = LONG_AGO, teamId = id) =>
            prisma.meeting.create({ data: { teamId, leadId, title: "Call", startTime, endTime: startTime, createdAt } });
        const email = (leadId: string, createdAt: Date, over: Over = {}) =>
            prisma.email.create({ data: { leadId, campaignId: campaign.id, subject: "Hi", body: "Hi", status: "sent", createdAt, ...over } });
        const message = (leadId: string, createdAt: Date, over: Over = {}) =>
            prisma.message.create({ data: { leadId, content: "Hi", direction: "INBOUND", platform: "EMAIL", createdAt, ...over } });
        const whatsApp = (leadId: string, createdAt: Date, over: Over = {}) =>
            prisma.whatsAppMessage.create({ data: { leadId, teamId: id, body: "Hi", direction: "INBOUND", status: "received", createdAt, ...over } });
        const activity = (leadId: string, type: string, createdAt: Date) =>
            prisma.leadActivity.create({ data: { leadId, channel: "CALL", type, title: type, createdAt } });
        const deals = (period = lastWeek(NOW)): Promise<Deals> => getDeals(id, period, LONG_AGO, NOW);
        const stalled = async () => (await deals()).stalled!.longest.map((deal) => deal.id).sort();
        return { id, lead, quiet, meeting, email, message, whatsApp, activity, deals, stalled };
    }
    const november = at("2026-11-10T10:00");
    const won = (wonAt: Date | null = november) => ({ status: "WON", pipelineState: "CLOSED_WON", wonAt });
    const lost = (lostAt: Date | null = november) => ({ status: "LOST", pipelineState: "CLOSED_LOST", hotAt: LONG_AGO, lostAt });

    beforeAll(async () => {
        ({ prisma } = await import("@/lib/db"));
        ({ getDeals } = await import("./deals"));
        ({ moveLeadStage } = await import("@/modules/lead-stage/leadStage"));
    }, 60_000);

    afterAll(async () => {
        if (!prisma) return;
        const where = { teamId: { in: teams } };
        for (const table of ["emailEvent", "email", "whatsAppMessage", "meeting", "suppressionEntry", "lead", "campaign"] as const) {
            await (prisma[table] as { deleteMany: (args: object) => Promise<unknown> }).deleteMany({ where: table === "email" ? { campaign: where } : where });
        }
        await prisma.team.deleteMany({ where: { id: { in: teams } } });
    }, 60_000);

    describe("closed", () => {
        it("a cold lead who says no is not a deal, so it does not change the win rate", async () => {
            const team = await newTeam();
            for (let i = 0; i < 10; i++) await team.lead(won());
            for (let i = 0; i < 10; i++) await team.lead(lost());
            const before = (await team.deals()).closed!;
            expect(before).toMatchObject({ won: 10, lost: 10, winRate: 50 });
            await team.lead({ ...lost(), hotAt: null, lostReason: "PRICE" });
            await team.lead({ ...lost(null), hotAt: null });
            expect((await team.deals()).closed).toEqual(before);
        });

        it("a lost lead is a deal when it was once Hot or had a meeting of this team", async () => {
            const [team, other] = [await newTeam(), await newTeam()];
            await team.lead(lost());
            await team.meeting(await team.lead({ ...lost(), hotAt: null }), at("2026-10-01T10:00"));
            await team.meeting(await team.lead({ ...lost(), hotAt: null }), at("2026-10-01T10:00"), LONG_AGO, other.id);
            expect((await team.deals()).closed).toMatchObject({ won: 0, lost: 2 });
        });

        it("counts both spellings of won and lost, a deal only once, and a win over a loss", async () => {
            const team = await newTeam();
            for (const over of [{ status: "LOST" }, { status: "CLOSED_LOST" }, { status: "DNC", pipelineState: "CLOSED_LOST" }]) {
                await team.lead({ hotAt: LONG_AGO, lostAt: november, ...over });
            }
            for (const over of [{ status: "WON" }, { status: "CLOSED_WON" }, { status: "REPLIED", pipelineState: "CLOSED_WON" }, { status: "LOST", pipelineState: "CLOSED_WON", lostAt: november }]) {
                await team.lead({ wonAt: november, ...over });
            }
            await team.lead({ status: "CONVERTED", hotAt: LONG_AGO, wonAt: november, lostAt: november });
            expect((await team.deals()).closed).toMatchObject({ won: 4, lost: 3 });
        });

        it("takes the first and last moment of the 13 weeks in India, and nothing outside them", async () => {
            const team = await newTeam();
            for (const date of ["2026-09-21T00:00", "2026-12-20T23:59:59.999"]) {
                await team.lead(won(at(date)));
                await team.lead(lost(at(date)));
            }
            for (const date of ["2026-09-20T23:59:59.999", "2026-12-21T00:00"]) {
                await team.lead(won(at(date)));
                await team.lead(lost(at(date)));
            }
            expect((await team.deals()).closed).toMatchObject({ won: 2, lost: 2 });
            // This week so far: from Mon 28 Sep up to now.
            expect((await team.deals(thisWeekSoFar(NOW))).closed).toMatchObject({ won: 2, lost: 2 });
        });

        it("leaves out wins and losses with no date, and says how many there are", async () => {
            const team = await newTeam();
            await team.lead(won(null));
            await team.lead(won(null));
            await team.lead(lost(null));
            expect((await team.deals()).closed).toMatchObject({ won: 0, lost: 0, reasons: [], undated: { won: 2, lost: 1 } });
        });

        it("counts why deals were lost, only of deals lost in these weeks", async () => {
            const team = await newTeam();
            for (const lostReason of ["PRICE", "PRICE", "OTHER", null, "NOT_ON_THE_LIST"]) await team.lead({ ...lost(), lostReason });
            await team.lead({ ...lost(at("2026-09-01T00:00")), lostReason: "NO_BUDGET" });
            await team.lead({ ...won(), lostReason: "BAD_TIMING" });
            expect((await team.deals()).closed!.reasons.map(({ key, count }) => [key, count])).toEqual([["PRICE", 2], ["OTHER", 1], ["NOT_GIVEN", 2]]);
        });

        it("gives the median days from the lead's creation to the win, not of wins outside the weeks", async () => {
            const team = await newTeam();
            for (const days of [1, 2, 10, 40, 100]) await team.lead({ ...won(), createdAt: new Date(november.getTime() - days * 24 * 60 * 60 * 1000) });
            await team.lead({ ...won(at("2026-09-01T00:00")), createdAt: LONG_AGO });
            expect((await team.deals()).closed!.medianDaysToWin).toBe(10);
            // Won in the same write that added the lead: the win can be a moment older.
            await team.lead({ ...won(), createdAt: new Date(november.getTime() + 5) });
            expect((await team.deals()).closed!.medianDaysToWin).toBe(6);
        });

        it("a loss leaves the numbers when the lead is reopened, and its reason does not come back", async () => {
            const team = await newTeam();
            const id = await team.quiet();
            const move = (to: "CLOSED_LOST" | "HOT" | "CLOSED_WON", lostReason?: "PRICE") =>
                moveLeadStage(prisma, { leadId: id, teamId: team.id, to, cause: "PERSON", why: "x", lost: lostReason && { reason: lostReason } });
            const saved = () => prisma.lead.findUniqueOrThrow({ where: { id }, select: { lostReason: true, lostNote: true, lostAt: true } });
            const closed = async () => (await getDeals(team.id, thisWeekSoFar(new Date()), LONG_AGO, new Date(Date.now() + 1000))).closed!;

            await move("CLOSED_LOST", "PRICE");
            expect(await saved()).toMatchObject({ lostReason: "PRICE", lostNote: null });
            await move("HOT");
            expect(await saved()).toEqual({ lostReason: null, lostNote: null, lostAt: null });
            expect((await closed()).lost).toBe(0);
            await move("CLOSED_LOST");
            expect((await saved()).lostReason).toBeNull();
            await move("CLOSED_WON");
            expect(await saved()).toEqual({ lostReason: null, lostNote: null, lostAt: null });
        });
    });

    describe("stalled", () => {
        it("a deal 14 days in its stage is stalled, one 13 days is not", async () => {
            const team = await newTeam();
            const stalled = await team.quiet({ pipelineStateChangedAt: daysAgo(14) });
            await team.quiet({ pipelineStateChangedAt: daysAgo(13) });
            await team.quiet({ pipelineStateChangedAt: daysAgo(14, 1) });
            expect(await team.stalled()).toEqual([stalled]);
        });

        it("counts from the lead's creation when no stage change was saved", async () => {
            const team = await newTeam();
            const old = await team.quiet({ pipelineStateChangedAt: null, createdAt: daysAgo(30) });
            await team.quiet({ pipelineStateChangedAt: null, createdAt: daysAgo(3) });
            expect((await team.deals()).stalled!.longest).toMatchObject([{ id: old, days: 30 }]);
        });

        it("an untouched import is never stalled, nor is a deal that is closed", async () => {
            const team = await newTeam();
            await team.lead({ source: "csv_import" });
            await team.lead({ pipelineState: "WARM", pipelineStateChangedAt: daysAgo(60) });
            for (const over of [won(), lost(), { status: "WON" }, { status: "CLOSED_LOST" }, { status: "CONVERTED" }]) await team.quiet(over);
            expect(await team.stalled()).toEqual([]);
        });

        it("a deal in any open stage can stall, also after its meeting was held", async () => {
            const team = await newTeam();
            const held = await team.quiet({ pipelineState: "COMPLETED" });
            const met = await team.quiet({ pipelineState: "COORDINATING", hotAt: null });
            await team.meeting(met, daysAgo(25));
            expect(await team.stalled()).toEqual([held, met].sort());
        });

        it("is not stalled after a touch yesterday, or with a meeting tomorrow", async () => {
            const team = await newTeam();
            const yesterday = daysAgo(1);
            await team.email(await team.quiet(), yesterday);
            await team.email(await team.quiet(), LONG_AGO, { repliedAt: yesterday });
            await team.message(await team.quiet(), yesterday);
            await team.message(await team.quiet(), yesterday, { direction: "OUTBOUND", status: "sent" });
            await team.whatsApp(await team.quiet(), yesterday);
            await team.whatsApp(await team.quiet(), yesterday, { direction: "OUTBOUND", status: "sent" });
            for (const type of ["CALL_CONTACTED", "CALL_REPLIED", "LINKEDIN_OUTREACH_DONE"]) await team.activity(await team.quiet(), type, yesterday);
            await team.meeting(await team.quiet(), yesterday);
            await team.meeting(await team.quiet(), daysAgo(-1)); // tomorrow, booked long ago
            await team.meeting(await team.quiet(), daysAgo(30), yesterday); // an older meeting, written down yesterday
            expect(await team.stalled()).toEqual([]);
        });

        it("is still stalled after an older touch, a draft, an AI note or an automatic log entry", async () => {
            const team = await newTeam();
            const yesterday = daysAgo(1);
            const ids = [await team.quiet(), await team.quiet(), await team.quiet(), await team.quiet()];
            await team.message(ids[0]!, daysAgo(15));
            await team.meeting(ids[0]!, daysAgo(15));
            await team.email(ids[1]!, yesterday, { status: "draft" });
            await team.message(ids[1]!, yesterday, { direction: "OUTBOUND", status: "draft" });
            await team.message(ids[2]!, yesterday, { platform: "INTERNAL_NOTE" });
            await team.activity(ids[3]!, "STAGE_CHANGED", yesterday);
            expect(await team.stalled()).toEqual([...ids].sort());
        });

        it("leaves out people who must not be contacted", async () => {
            const team = await newTeam();
            for (const status of ["DNC", "unsubscribed", "BOUNCED"]) await team.quiet({ status });
            await team.quiet({ email: "Blocked@Example.com" });
            await prisma.suppressionEntry.create({ data: { teamId: team.id, email: "blocked@example.com" } });
            expect(await team.stalled()).toEqual([]);
        });

        it("adds up all of them and lists the five that wait longest", async () => {
            const team = await newTeam();
            const ids: string[] = [];
            for (const [index, value] of [100, 0, null, 250.5, 40, 1000].entries()) ids.push(await team.quiet({ value, fullName: `Lead ${index}`, pipelineStateChangedAt: daysAgo(60 - index) }));
            const { stalled } = await team.deals();
            expect(stalled).toMatchObject({ count: 6, value: 1390.5, withoutValue: 2 });
            expect(stalled!.longest.map(({ id, days, value }) => [id, days, value])).toEqual([[ids[0], 60, 100], [ids[1], 59, null], [ids[2], 58, null], [ids[3], 57, 250.5], [ids[4], 56, 40]]);
        });
    });

    it("one team never sees another's deals", async () => {
        const [a, b] = [await newTeam(), await newTeam()];
        await a.lead(won());
        await a.lead({ ...lost(), lostReason: "PRICE" });
        const mine = await a.quiet({ value: 10 });
        const seen = await b.deals();
        expect(seen.closed).toMatchObject({ won: 0, lost: 0, reasons: [] });
        expect(seen.stalled).toEqual({ count: 0, value: 0, withoutValue: 0, longest: [] });
        expect(await a.stalled()).toEqual([mine]);
    });
});
