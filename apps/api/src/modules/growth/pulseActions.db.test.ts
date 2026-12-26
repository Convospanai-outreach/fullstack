/**
 * The whole path of the Growth Pulse's actions, against a real Postgres: made-up leads, spend, orders, replies and deals go in,
 * and the page's data and the Monday email come out with numbers worked out by hand. Same guard as growthPulse.db.test.ts:
 * it writes rows, so it runs only against a throwaway loopback database (CI's API job).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { lastWeek, parseWeek, thisWeekSoFar } from "./period";
import { renderPulseEmail } from "./pulseEmail";

const DISPOSABLE = ["/craftmyfunnel_api_ci", "/cmf_mcp_review"];
const target = (() => { try { return new URL(process.env["DATABASE_URL"] ?? ""); } catch { return null; } })();
const disposable = !!target && ["localhost", "127.0.0.1"].includes(target.hostname) && DISPOSABLE.includes(target.pathname);

/** A time on the India clock. */
const at = (value: string) => new Date(`${value}+05:30`);
const day = (date: string) => new Date(`${date}T00:00:00Z`); // how AdSpend holds a date
/** "Sep" or "Sept": the short month depends on the runtime. */
const SEPT = new Intl.DateTimeFormat("en-GB", { month: "short" }).format(new Date("2026-09-15"));
const NOW = at("2026-12-24T14:15");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 24 * 60 * 60 * 1000);

/*
 * Worked by hand. NOW is Thursday 24 Dec 2026, 14:15 in India. The week shown is Mon 14 to Sun 20 Dec, against 7 to 13 Dec.
 *
 * Team "deals": people waiting, meetings to book and a warning sign.
 *   Stalled        three open deals, 10,000 + 2,500 + no value = 12,500, one of three without. The oldest is 96 days in its stage.
 *                  A fourth has a meeting tomorrow, so it is not stalled.
 *   Not contacted  5 new leads, 2 got an email: 3 of 5. The 10 cold leads of July and 4 of October have no contact either. No leads in the four weeks before, so there is no usual rate to size it.
 *   Win rate       21 Sep to 20 Dec: 6 won (the first on Mon 21 Sep 00:00) and 24 lost, 6 of 30 = 20%.
 *                  22 Jun to 20 Sep: 20 won (the last on Sun 20 Sep 23:59:59.999) and 20 lost, 20 of 40 = 50%.
 *                  Half of 30 is 15, so 9 fewer. A cold lead who said no, and a loss with no date, are in neither.
 *                  New leads: 4 in October and the 5 of the week = 9, against 10 in July. Exactly 90%, so steady.
 *   Spend          300 INR for 14 to 16 Dec only: 3 of 7 days, so its cost is not compared.
 *
 * Team "sales": nobody waiting and no meeting to win back, so three warning signs.
 *   Cost           Ads leads: 20 in the week, 25 before.
 *                  5,000 INR for 30 Nov to 13 Dec is half in the week before: 2,500 / 25 = 100 a lead.
 *                  2,000 + 1,000 INR in the week: 3,000 / 20 = 150 a lead. 20 leads at 100 are 2,000, so 1,000 INR more.
 *                  10 USD in both weeks does not rise, and is in no INR number.
 *   Reply mood     In the week 4 interested (one only after a person's correction), 3 questions, 11 not interested, 1 asked to stop
 *                  and 1 with no label: 4 of 20 = 20%. Two away messages are left out. Before: 10 of 25 = 40%.
 *                  40% of 20 is 8, so 4 fewer.
 *   One product    23 Nov to 20 Dec. The course: 8 orders of 1,000 INR, one with 400 given back = 7,600. The guide: 4 of 475 = 1,900.
 *                  7,600 of 9,500 = 80%, 12 paid orders. Not in it: a course order of 5,000 refunded in full, one a second before
 *                  23 Nov, and two guide orders in USD.
 *
 * Team "other" has large numbers of its own in every table, and only its own 60 cold leads to contact (30 of July, 30 of October).
 */
describe.skipIf(!disposable)("the actions of the Growth Pulse, from the database to the page and the email", () => {
    let prisma: typeof import("@/lib/db")["prisma"];
    let getGrowthPulse: typeof import("./growthPulse")["getGrowthPulse"];
    const teams: string[] = [];
    let ids: Record<"deals" | "sales" | "other", string>;

    async function newTeam(name: string) {
        const teamId = `pulse-actions-${name}-${randomUUID()}`;
        await prisma.team.create({ data: { id: teamId, name } });
        teams.push(teamId);
        const campaign = await prisma.campaign.create({ data: { teamId, name: "Campaign" } });
        const lead = async (createdAt: Date, over: Record<string, unknown> = {}) =>
            (await prisma.lead.create({ data: { teamId, source: "landing_page", createdAt, ...over } })).id;
        /** A new lead that got an email the same hour. */
        const contacted = async (createdAt: Date, source: string) => {
            const id = await lead(createdAt, { source });
            await prisma.email.create({ data: { leadId: id, campaignId: campaign.id, subject: "Hi", body: "Hi", status: "sent", createdAt } });
            return id;
        };
        const meeting = (leadId: string, createdAt: Date, startTime: Date) =>
            prisma.meeting.create({ data: { teamId, leadId, title: "Call", startTime, endTime: startTime, createdAt } });
        const spend = (channel: string, startDate: string, endDate: string, amount: number, over: Record<string, unknown> = {}) =>
            prisma.adSpend.create({ data: { teamId, channel, startDate: day(startDate), endDate: day(endDate), amount: amount * 100, currency: "INR", entry: "MANUAL", ...over } });
        const reply = async (leadId: string, createdAt: Date, label: string | null, humanCorrection: string | null = null) => {
            const { id } = await prisma.message.create({ data: { leadId, content: "Hi", direction: "INBOUND", platform: "EMAIL", isRead: true, createdAt } });
            if (label) await prisma.replyTracker.create({ data: { leadId, emailId: id, senderEmail: "a@example.com", subject: "Re", body: "Hi", aiClassification: label, aiConfidence: 1, humanCorrection } });
        };
        const product = async (title: string) => (await prisma.product.create({ data: { teamId, name: title, priceAmount: 100, currency: "INR" } })).id;
        const order = (productId: string, amount: number, createdAt: Date, over: Record<string, unknown> = {}) =>
            prisma.order.create({ data: { teamId, productId, gateway: "RAZORPAY", amount: amount * 100, currency: "INR", status: "CAPTURED", createdAt, ...over } });
        return { teamId, lead, contacted, meeting, spend, reply, product, order };
    }
    const times = async (count: number, make: () => Promise<unknown>) => { for (let i = 0; i < count; i++) await make(); };

    async function fillDeals() {
        const team = await newTeam("deals");
        const may = at("2026-05-02T10:00"); // before both spans, so these are in no count of new leads
        const won = (wonAt: Date) => team.lead(may, { status: "WON", pipelineState: "CLOSED_WON", hotAt: may, wonAt });
        const lost = (lostAt: Date | null, hotAt: Date | null = may) => team.lead(may, { status: "LOST", pipelineState: "CLOSED_LOST", hotAt, lostAt });
        await times(19, () => won(at("2026-08-01T10:00")));
        await won(at("2026-09-20T23:59:59.999"));
        await times(20, () => lost(at("2026-08-02T10:00")));
        await won(at("2026-09-21T00:00"));
        await times(4, () => won(at("2026-11-01T10:00")));
        await won(at("2026-12-15T10:00"));
        await times(24, () => lost(at("2026-11-02T10:00")));
        await lost(at("2026-11-02T10:00"), null);
        await lost(null);

        const open = (value: number | null, pipelineStateChangedAt: Date) => team.lead(may, { status: "REPLIED", pipelineState: "HOT", hotAt: may, value, pipelineStateChangedAt });
        await open(10_000, daysAgo(96));
        await open(2_500, daysAgo(30));
        await open(null, daysAgo(14));
        await team.meeting(await open(99_000, daysAgo(40)), at("2026-12-01T10:00"), at("2026-12-25T10:00"));

        await times(10, () => team.lead(at("2026-07-01T10:00")));
        await times(4, () => team.lead(at("2026-10-01T10:00")));
        await times(3, () => team.lead(at("2026-12-15T10:00")));
        await times(2, () => team.contacted(at("2026-12-16T10:00"), "landing_page"));
        await team.spend("landing_pages", "2026-12-14", "2026-12-16", 300);
        return team.teamId;
    }

    async function fillSales() {
        const team = await newTeam("sales");
        const [week, before] = [at("2026-12-16T10:00"), at("2026-12-09T10:00")];
        const regular = await team.contacted(at("2026-06-01T10:00"), "landing_page");
        await times(19, () => team.contacted(week, "FACEBOOK_LEADS"));
        await team.meeting(await team.contacted(week, "FACEBOOK_LEADS"), at("2026-12-17T10:00"), at("2026-12-30T10:00"));
        await times(25, () => team.contacted(before, "FACEBOOK_LEADS"));
        await team.spend("meta_ads", "2026-11-30", "2026-12-13", 5_000);
        await team.spend("meta_ads", "2026-12-14", "2026-12-20", 2_000, { campaignName: "Diwali" });
        await team.spend("meta_ads", "2026-12-14", "2026-12-20", 1_000, { campaignName: "New year" });
        for (const [start, end] of [["2026-12-07", "2026-12-13"], ["2026-12-14", "2026-12-20"]] as const) await team.spend("meta_ads", start, end, 10, { currency: "USD" });

        await times(3, () => team.reply(regular, week, "INTERESTED"));
        await team.reply(regular, week, "NOT_INTERESTED", "INTERESTED");
        await times(3, () => team.reply(regular, week, "QUESTION"));
        await times(11, () => team.reply(regular, week, "NOT_INTERESTED"));
        await team.reply(regular, week, "DNC");
        await team.reply(regular, week, null);
        await times(2, () => team.reply(regular, week, "OOO"));
        await times(10, () => team.reply(regular, before, "INTERESTED"));
        await times(15, () => team.reply(regular, before, "NOT_INTERESTED"));

        const course = await team.product("Ana & Tom's course");
        const guide = await team.product("Guide");
        await team.product("Kit"); // never sold
        await team.order(course, 1_000, at("2026-11-23T00:00"));
        await team.order(course, 1_000, week, { refundedAmount: 40_000 });
        await times(6, () => team.order(course, 1_000, week));
        await team.order(course, 5_000, week, { status: "REFUNDED", refundedAmount: 500_000 });
        await team.order(course, 9_000, at("2026-11-22T23:59:59"));
        await times(4, () => team.order(guide, 475, before));
        await times(2, () => team.order(guide, 90_000, week, { currency: "USD" }));
        return team.teamId;
    }

    async function fillOther() {
        const team = await newTeam("other");
        const week = at("2026-12-16T10:00");
        const lead = await team.contacted(week, "FACEBOOK_LEADS");
        await times(30, () => team.reply(lead, week, "NOT_INTERESTED"));
        await team.spend("meta_ads", "2026-12-14", "2026-12-20", 700_000);
        const only = await team.product("Only product");
        await times(12, () => team.order(only, 100_000, week));
        for (const lostAt of [week, at("2026-08-01T10:00")]) {
            await times(25, () => team.lead(at("2026-05-02T10:00"), { status: "LOST", pipelineState: "CLOSED_LOST", hotAt: week, lostAt }));
            await times(30, () => team.lead(at(lostAt === week ? "2026-10-01T10:00" : "2026-07-01T10:00")));
        }
        return team.teamId;
    }

    const pulseOf = async (teamId: string, period = lastWeek(NOW)) => {
        const pulse = await getGrowthPulse(teamId, period, NOW);
        if (pulse.isNewTeam) throw new Error("this team has leads");
        return pulse;
    };
    /** The part of the plain-text email with the actions. */
    const actionsIn = (pulse: Awaited<ReturnType<typeof pulseOf>>) => {
        const { text, html } = renderPulseEmail({ recipientName: "Priya", teamName: null, pulse });
        return { html, lines: text.slice(text.indexOf("Do this next"), text.indexOf("Open Growth Pulse")).trim().split("\n") };
    };

    beforeAll(async () => {
        vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://app.example.test");
        ({ prisma } = await import("@/lib/db"));
        ({ getGrowthPulse } = await import("./growthPulse"));
        ids = { deals: await fillDeals(), sales: await fillSales(), other: await fillOther() };
    }, 120_000);

    afterAll(async () => {
        vi.unstubAllEnvs();
        if (!prisma) return;
        const where = { teamId: { in: teams } };
        await prisma.order.deleteMany({ where });
        await prisma.product.deleteMany({ where });
        await prisma.adSpend.deleteMany({ where });
        await prisma.meeting.deleteMany({ where });
        await prisma.replyTracker.deleteMany({ where: { lead: where } });
        await prisma.message.deleteMany({ where: { lead: where } });
        await prisma.email.deleteMany({ where: { campaign: where } });
        await prisma.lead.deleteMany({ where });
        await prisma.campaign.deleteMany({ where });
        await prisma.team.deleteMany({ where: { id: { in: teams } } });
    }, 60_000);

    it("team with deals: stalled deals, leads not contacted and a falling win rate, on the page and in the email", async () => {
        const pulse = await pulseOf(ids.deals);
        expect(pulse.numbers).toEqual({ current: { leads: 5, replies: 0, meetings: 0, won: 1 }, previous: { leads: 0, replies: 0, meetings: 0, won: 0 } });
        expect(pulse.actions).toEqual([
            {
                key: "stalled_deals",
                what: "Follow up on the 3 deals that have stalled",
                why: "Right now 3 open deals have been in the same stage for 14 days or more, with no message, call or meeting in the last 14 days. The longest has been there for 96 days.",
                worth: { value: 12_500, unit: "in deal value", how: "not won yet; 1 of the 3 has no value" },
                href: "/pipeline",
            },
            {
                key: "leads_not_contacted",
                what: "Contact the 3 new leads nobody has reached yet",
                why: "3 of the week's 5 new leads still have no contact recorded. Right now 14 older cold leads have none either.",
                worth: null,
                href: "/leads?pipelineState=COLD",
            },
            {
                key: "win_rate_falling",
                what: "Go through the deals you lost and save why",
                why: `6 of 30 closed deals were won (20%) from 21 ${SEPT} to 20 Dec. From 22 Jun to 20 ${SEPT} it was 20 of 40 (50%). New leads were 9, against 10 before.`,
                worth: { value: 9, unit: "deals", how: "fewer deals won than at the earlier win rate" },
                href: "/leads?pipelineState=CLOSED_LOST",
            },
        ]);
        expect(pulse.notSeen).toContain("Ad spend for Landing pages (INR) is entered for only some days of the two weeks, so its cost per lead is not compared.");

        expect(actionsIn(pulse).lines).toEqual([
            "Do this next",
            "",
            "- Follow up on the 3 deals that have stalled",
            "  Right now 3 open deals have been in the same stage for 14 days or more, with no message, call or meeting in the last 14 days. The longest has been there for 96 days.",
            "  Size: 12,500 in deal value (not won yet; 1 of the 3 has no value)",
            "  https://app.example.test/pipeline",
            "",
            "- Contact the 3 new leads nobody has reached yet",
            "  3 of the week's 5 new leads still have no contact recorded. Right now 14 older cold leads have none either.",
            "  Too early to size",
            "  https://app.example.test/leads?pipelineState=COLD",
            "",
            "- Go through the deals you lost and save why",
            `  6 of 30 closed deals were won (20%) from 21 ${SEPT} to 20 Dec. From 22 Jun to 20 ${SEPT} it was 20 of 40 (50%). New leads were 9, against 10 before.`,
            "  Size: 9 deals (fewer deals won than at the earlier win rate)",
            "  https://app.example.test/leads?pipelineState=CLOSED_LOST",
            "",
            "\"Right now\" is when this email was sent, not the week above.",
        ]);
    });

    it("the Deals section holds the same numbers, and the earlier ones are its own numbers of 13 weeks before", async () => {
        const { deals } = await pulseOf(ids.deals);
        expect(deals.closed).toMatchObject({ from: at("2026-09-21T00:00"), to: at("2026-12-21T00:00"), won: 6, lost: 24, winRate: 20, undated: { won: 0, lost: 1 } });
        expect(deals.stalled).toMatchObject({ count: 3, value: 12_500, withoutValue: 1 });
        const earlier = await pulseOf(ids.deals, parseWeek("2026-09-14", NOW)!);
        expect(earlier.deals.closed).toMatchObject({ from: at("2026-06-22T00:00"), to: at("2026-09-21T00:00"), won: 20, lost: 20, winRate: 50 });
    });

    it("team with sales: rising cost, dropping reply mood and one product carrying sales, on the page and in the email", async () => {
        const pulse = await pulseOf(ids.sales);
        expect(pulse.numbers).toEqual({ current: { leads: 20, replies: 1, meetings: 1, won: 0 }, previous: { leads: 25, replies: 1, meetings: 0, won: 0 } });
        expect(pulse.actions).toEqual([
            {
                key: "cost_rising",
                what: "Check your spend on Facebook and Instagram ads before you add more",
                why: "Facebook and Instagram ads: a new lead cost 150 INR, up from 100 INR. Spend was 3,000 INR, up from 2,500 INR.",
                worth: { value: 1000, unit: "INR", how: "above the earlier cost per lead, for the week's 20 new leads" },
                href: "/analytics/channels?from=2026-12-13T18%3A30%3A00.000Z&to=2026-12-20T18%3A30%3A00.000Z",
            },
            {
                key: "reply_mood_dropping",
                what: "Read the week's replies before you send more messages",
                why: "4 of 20 replies on email, Instagram and Facebook were interested (20%). The week before it was 10 of 25 (40%).",
                worth: { value: 4, unit: "replies", how: "fewer interested replies than at the earlier share" },
                href: "/inbox",
            },
            {
                key: "one_product_carries_sales",
                what: "Promote another product next to \"Ana & Tom's course\"",
                why: "From 23 Nov to 20 Dec, \"Ana & Tom's course\" brought in 7,600 INR of the 9,500 INR net revenue (80%). There were 12 paid orders in INR.",
                worth: { value: 7600, unit: "INR", how: "net revenue from that product in those four weeks" },
                href: "/analytics/products?from=2026-11-22T18%3A30%3A00.000Z&to=2026-12-20T18%3A30%3A00.000Z",
            },
        ]);
        expect(pulse.notSeen.join()).not.toContain("d spend");

        const { html, lines } = actionsIn(pulse);
        expect(lines).toEqual([
            "Do this next",
            "",
            "- Check your spend on Facebook and Instagram ads before you add more",
            "  Facebook and Instagram ads: a new lead cost 150 INR, up from 100 INR. Spend was 3,000 INR, up from 2,500 INR.",
            "  Size: 1,000 INR (above the earlier cost per lead, for the week's 20 new leads)",
            "  https://app.example.test/analytics/channels?from=2026-12-13T18%3A30%3A00.000Z&to=2026-12-20T18%3A30%3A00.000Z",
            "",
            "- Read the week's replies before you send more messages",
            "  4 of 20 replies on email, Instagram and Facebook were interested (20%). The week before it was 10 of 25 (40%).",
            "  Size: 4 replies (fewer interested replies than at the earlier share)",
            "  https://app.example.test/inbox",
            "",
            "- Promote another product next to \"Ana & Tom's course\"",
            "  From 23 Nov to 20 Dec, \"Ana & Tom's course\" brought in 7,600 INR of the 9,500 INR net revenue (80%). There were 12 paid orders in INR.",
            "  Size: 7,600 INR (net revenue from that product in those four weeks)",
            "  https://app.example.test/analytics/products?from=2026-11-22T18%3A30%3A00.000Z&to=2026-12-20T18%3A30%3A00.000Z",
        ]);
        expect(html).toContain("&quot;Ana &amp; Tom&#39;s course&quot; brought in 7,600 INR");
        expect(html).not.toContain("Ana & Tom's");
    });

    it("the pages those actions open show the same numbers for the same dates", async () => {
        const { getSpendReport } = await import("./adSpendReport");
        const { getProductReport } = await import("./productReport");
        const { lines } = await getSpendReport(ids.sales, lastWeek(NOW), NOW);
        expect(lines.map(({ currency, current, previous }) => [currency, current.spend, current.leads, current.costPerLead, previous.spend, previous.leads, previous.costPerLead])).toEqual([
            ["INR", 300_000, 20, 15_000, 250_000, 25, 10_000],
            ["USD", 1_000, 20, 50, 1_000, 25, 40],
        ]);
        const { currencies } = await getProductReport(ids.sales, { from: at("2026-11-23T00:00"), to: at("2026-12-21T00:00") }, NOW);
        expect(currencies.map(({ currency, revenue, paidOrders, top }) => [currency, revenue.current, paidOrders.current, top.map((item) => [item.name, item.revenue.current])])).toEqual([
            ["INR", 950_000, 12, [["Ana & Tom's course", 760_000], ["Guide", 190_000]]],
            ["USD", 18_000_000, 2, [["Guide", 18_000_000]]],
        ]);
        const { replyMood } = await pulseOf(ids.sales);
        expect(replyMood.slice(0, 2)).toMatchObject([
            { counts: { interested: 4, question: 3, notInterested: 11, askedToStop: 1, notRead: 1 }, total: 20, away: 2, rates: { interested: 20 } },
            { counts: { interested: 10 }, total: 25, away: 0, rates: { interested: 40 } },
        ]);
    });

    it("leaves out what is about now or not over in other weeks", async () => {
        // 7 to 13 Dec: no new lead of the first team, and what is stalled now says nothing about it. 4 new leads against 10 are not steady.
        expect((await pulseOf(ids.deals, parseWeek("2026-12-07", NOW)!)).actions).toEqual([]);
        // This week so far: the deals are still stalled. The four weeks up to now, from 30 Nov, have 11 INR orders:
        // 7 of the course (6,600) and 4 of the guide (1,900), 77.6%. Replies are not compared. No ads lead came in, so there is no
        // cost per lead, and the channel itself has fallen from the 20 it had by Thursday last week.
        const soFar = await pulseOf(ids.sales, thisWeekSoFar(NOW));
        expect(soFar.actions.map(({ key }) => key)).toEqual(["channel_falling", "one_product_carries_sales"]);
        expect(soFar.actions[1]!.why).toBe("From 30 Nov to 24 Dec, 2:15 pm, \"Ana & Tom's course\" brought in 6,600 INR of the 8,500 INR net revenue (77.6%). There were 11 paid orders in INR.");
        expect((await pulseOf(ids.deals, thisWeekSoFar(NOW))).actions.map(({ key }) => key)).toEqual(["stalled_deals", "leads_not_contacted", "win_rate_falling"]);
    });

    it("shows the other team nothing of these two, only its own older leads", async () => {
        const pulse = await pulseOf(ids.other);
        expect(pulse.numbers.current).toEqual({ leads: 1, replies: 1, meetings: 0, won: 0 });
        expect(pulse.actions).toEqual([{
            key: "leads_not_contacted",
            what: "Contact the 60 older leads nobody has reached yet",
            why: "Right now 60 cold leads from before the week shown have no contact recorded.",
            worth: { value: 60, unit: "leads", how: "waiting for a first contact" },
            href: "/leads?pipelineState=COLD",
        }]);
        expect(pulse.deals).toMatchObject({ closed: { won: 0, lost: 25 }, stalled: { count: 0 } });
        expect(renderPulseEmail({ recipientName: null, teamName: null, pulse }).text).not.toContain("Nothing needs to change this week.");
    });

    it("team that imported a list and never started: connect a mailbox first, then the plain advice once there is one", async () => {
        const { teamId, lead } = await newTeam("imported");
        await times(25, () => lead(at("2026-12-09T10:00"), { source: null }));
        const pulse = await pulseOf(teamId);
        expect(pulse.headline).toBe("Nothing new was recorded: 0 new leads, down from 25.");
        expect(actionsIn(pulse).lines).toEqual([
            "Do this next",
            "",
            "- Connect a mailbox, then contact the 25 older leads nobody has reached yet",
            "  Right now 25 cold leads from before the week shown have no contact recorded. No mailbox is connected, so campaign emails cannot go out.",
            "  Size: 25 leads (waiting for a first contact)",
            "  https://app.example.test/settings/mailboxes",
            "",
            "\"Right now\" is when this email was sent, not the week above.",
        ]);
        const { id } = await prisma.connectedMailbox.create({ data: { teamId, email: `${randomUUID()}@example.com` } });
        expect((await pulseOf(teamId)).actions).toMatchObject([{ what: "Contact the 25 older leads nobody has reached yet", href: "/leads?pipelineState=COLD" }]);
        await prisma.connectedMailbox.delete({ where: { id } });
    });
});
