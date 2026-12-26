import { describe, expect, it } from "vitest";
import { sizeText } from "@/lib/growth/pulseCopy";
import { actionsFor, funnelFor, headlineFor, notSeen, type PulseAction, type PulseFacts, type Steps, type WeekNumbers } from "./pulseRules";

/** Midnight in India. */
const at = (date: string) => new Date(`${date}T00:00:00+05:30`);
/** "Sep" or "Sept": the short month depends on the runtime. */
const SEPT = new Intl.DateTimeFormat("en-GB", { month: "short" }).format(new Date("2026-09-15"));
const QUIET: WeekNumbers = { leads: 0, replies: 0, meetings: 0, won: 0 };
const steps = (leads = 0, contacted = 0, replied = 0, meetings = 0, won = 0): Steps => ({ leads, contacted, replied, meetings, won });
const channel = (key: string, label: string, current: number, previous: number) =>
    ({ key, label, current: { leads: current }, previous: { leads: previous } }) as unknown as PulseFacts["channels"][number];
const goal = (value: number, booked: number, behindBy: number) =>
    ({ goal: value, booked, pace: { expected: booked + behindBy, onPace: behindBy === 0, behindBy } });

const facts = (over: Partial<PulseFacts> = {}): PulseFacts => ({
    period: { from: at("2026-12-14"), to: at("2026-12-21") },
    numbers: { current: QUIET, previous: QUIET },
    steps: { current: steps(), usual: steps() },
    channels: [],
    notContacted: 0,
    rightNow: { repliesWaiting: 0, whatsAppWaiting: 0, olderNotContacted: 0, hasMailbox: true, meetingGoal: { goal: null, booked: 0, pace: null } },
    missing: { undatedWins: 0, callsLogged: 0 },
    spend: { hasSpend: false, lines: [] },
    sales: { period: { from: at("2026-11-23"), to: at("2026-12-21") }, currencies: [], products: 0 },
    deals: { closed: null, stalled: null },
    closedBefore: null,
    replyMood: [],
    ...over,
});
const now = (over: Partial<NonNullable<PulseFacts["rightNow"]>>) => facts({ rightNow: { ...facts().rightNow!, ...over } });
const find = (key: PulseAction["key"], over: PulseFacts) => actionsFor(over).find((action) => action.key === key);

// 100 leads, 80 contacted, 40 replied, 20 met, 10 won: half of those contacted reply, half of those meet.
const USUAL = steps(100, 80, 40, 20, 10);

describe("leads not contacted", () => {
    it("fires, sized by the share of contacted leads that usually book", () => {
        const action = find("leads_not_contacted", facts({ notContacted: 12, steps: { current: steps(30, 18), usual: USUAL } }))!;
        expect(action.what).toBe("Contact the 12 new leads nobody has reached yet");
        expect(action.why).toContain("12 of the week's 30 new leads");
        expect(action.worth).toEqual({ value: 3, unit: "meetings", how: "12 leads, at the rate of the four weeks before: 20 meetings from 80 contacted leads" });
        expect(action.href).toBe("/leads?pipelineState=COLD");
    });

    it("stays quiet when everyone was contacted", () => {
        expect(find("leads_not_contacted", facts({ steps: { current: steps(30, 30), usual: USUAL } }))).toBeUndefined();
    });

    it("gives no size with under 20 contacted leads, or when none of them booked", () => {
        const worth = (usual: Steps) => find("leads_not_contacted", facts({ notContacted: 12, steps: { current: steps(30, 18), usual } }))!.worth;
        expect(worth(steps(40, 19, 5, 5))).toBeNull();
        expect(worth(steps(40, 20, 5, 5))).toMatchObject({ value: 3 });
        expect(worth(steps(400, 200, 5, 0))).toBeNull();
    });

    it("names the older leads when the week has none left, so an imported list is not forgotten", () => {
        expect(actionsFor(now({ olderNotContacted: 1550 }))).toEqual([{
            key: "leads_not_contacted",
            what: "Contact the 1,550 older leads nobody has reached yet",
            why: "Right now 1,550 cold leads from before the week shown have no contact recorded.",
            worth: { value: 1550, unit: "leads", how: "waiting for a first contact" },
            href: "/leads?pipelineState=COLD",
        }]);
        expect(actionsFor(now({ olderNotContacted: 1 }))[0]).toMatchObject({
            what: "Contact the older lead nobody has reached yet",
            why: "Right now 1 cold lead from before the week shown has no contact recorded.",
        });
    });

    it("keeps the week's own leads and their size first, and adds the older ones to the reason", () => {
        const { rightNow } = now({ olderNotContacted: 1550 });
        const action = find("leads_not_contacted", facts({ rightNow, notContacted: 12, steps: { current: steps(30, 18), usual: USUAL } }))!;
        expect(action.what).toBe("Contact the 12 new leads nobody has reached yet");
        expect(action.why).toBe("12 of the week's 30 new leads still have no contact recorded. Right now 1,550 older cold leads have none either.");
        expect(action.worth).toMatchObject({ value: 3, unit: "meetings" });
    });

    it("says to connect a mailbox first when there is none and nobody was contacted in these weeks", () => {
        const { rightNow } = now({ olderNotContacted: 1550, hasMailbox: false });
        expect(find("leads_not_contacted", facts({ rightNow }))).toMatchObject({
            what: "Connect a mailbox, then contact the 1,550 older leads nobody has reached yet",
            why: "Right now 1,550 cold leads from before the week shown have no contact recorded. No mailbox is connected, so campaign emails cannot go out.",
            href: "/settings/mailboxes",
        });
        expect(find("leads_not_contacted", facts({ rightNow, notContacted: 1, steps: { current: steps(1), usual: steps() } }))!.what)
            .toBe("Connect a mailbox, then contact the new lead nobody has reached yet");
        // A team that reaches people another way, such as LinkedIn or WhatsApp, does not need one.
        for (const over of [{ current: steps(30, 1), usual: steps() }, { current: steps(), usual: steps(30, 1) }])
            expect(find("leads_not_contacted", facts({ rightNow, steps: over }))!.href).toBe("/leads?pipelineState=COLD");
        // With nobody to contact, a missing mailbox is no action.
        expect(actionsFor(now({ hasMailbox: false }))).toEqual([]);
    });
});

describe("replies waiting", () => {
    it("fires on unread replies older than a day", () => {
        expect(find("replies_waiting", now({ repliesWaiting: 1 }))).toMatchObject({
            what: "Answer the unread reply that has waited more than a day", why: "Right now 1 reply is unread more than 24 hours after it came in.",
            worth: { value: 1, unit: "replies" }, href: "/inbox",
        });
        expect(find("replies_waiting", now({ repliesWaiting: 5 }))!.what).toBe("Answer the 5 unread replies that have waited more than a day");
    });

    it("stays quiet with none, and when an older week is shown", () => {
        expect(find("replies_waiting", facts())).toBeUndefined();
        expect(find("replies_waiting", facts({ rightNow: null }))).toBeUndefined();
    });
});

describe("biggest drop-off", () => {
    const drop = (current: Steps, usual = USUAL) => find("biggest_drop_off", facts({ steps: { current, usual } }));

    it("fires on the step that loses most against its own average, sized in meetings", () => {
        // 60 contacted usually gives 30 replies; 10 is 20 short, and half of those who reply book.
        const action = drop(steps(70, 60, 10, 5, 2))!;
        expect(action.why).toBe("10 of 60 contacted leads replied (16.7%). In the four weeks before it was 40 of 80 (50%).");
        expect(action.worth).toEqual({ value: 10, unit: "meetings", how: "20 fewer replied than at that average, and 20 of the 40 leads who replied then booked a meeting" });
        expect(action.href).toBe("/campaigns");
    });

    it("stays quiet when every step keeps its average", () => {
        expect(drop(steps(50, 40, 20, 10, 5))).toBeUndefined();
    });

    it("needs 20 leads at the bottom, this week and in the four weeks", () => {
        expect(drop(steps(20, 20, 0))).toBeDefined();
        expect(drop(steps(19, 19, 0))).toBeUndefined();
        expect(drop(steps(60, 60, 0), steps(25, 20, 20, 5))).toBeDefined();
        expect(drop(steps(60, 60, 0), steps(25, 19, 19, 5))).toBeUndefined();
    });

    it("needs the rate to be under 0.8 of the average, not at it", () => {
        // Half of 200 is 100: 80 is exactly 0.8 of it, although 20 are missing.
        expect(drop(steps(200, 200, 80, 40, 20))).toBeUndefined();
        expect(drop(steps(200, 200, 79, 40, 20))).toBeDefined();
    });

    it("needs 5 leads missing", () => {
        // Half of 20 is 10: 5 is five short, 6 is four short. Both are under 0.8 of the average.
        expect(drop(steps(20, 20, 5, 3, 2))).toBeDefined();
        expect(drop(steps(20, 20, 6, 3, 2))).toBeUndefined();
    });

    it("names the step that costs most meetings, not the one that loses most leads", () => {
        // Contacted: 80 expected, 55 reached, 25 short, a quarter book: 6.25 meetings. Meetings: 20 expected from 40, 10 booked: 10 short.
        const action = drop(steps(100, 55, 40, 10, 5), steps(100, 80, 40, 20, 10))!;
        expect(action.why).toContain("10 of 40 leads who replied booked a meeting");
        expect(action.worth).toMatchObject({ value: 10, unit: "meetings" });
        expect(action.href).toBe("/inbox");
    });

    it("sizes a loss after the meeting in leads, since no meeting is lost", () => {
        const action = drop(steps(40, 40, 40, 40, 5), steps(100, 100, 100, 100, 50))!;
        expect(action.worth).toMatchObject({ value: 15, unit: "leads" });
        expect(action.href).toBe("/pipeline");
    });

    it("gives no size when too few leads got to that step before to say how many book", () => {
        expect(drop(steps(200, 200, 5, 1), steps(100, 80, 19, 10))!.worth).toBeNull();
    });

    it("is left out when it is the same leads as the not contacted action", () => {
        const current = steps(60, 20, 10, 5, 2);
        const action = drop(current)!;
        expect(action.why).toContain("20 of 60 new leads were contacted");
        const both = actionsFor(facts({ notContacted: 40, steps: { current, usual: USUAL } })).map((a) => a.key);
        expect(both).toEqual(["leads_not_contacted"]);
    });
});

describe("channel falling", () => {
    const fall = (...channels: PulseFacts["channels"]) => find("channel_falling", facts({ channels }));

    it("fires at 30% down from 20 or more, with both numbers", () => {
        const action = fall(channel("landing_pages", "Landing pages", 14, 20))!;
        expect(action.why).toBe("Landing pages: 14 new leads, down from 20.");
        expect(action.worth).toMatchObject({ value: 6, unit: "leads" });
        expect(action.href).toBe("/landing-agent");
    });

    it("stays quiet just above 30%, and with under 20 the week before", () => {
        expect(fall(channel("landing_pages", "Landing pages", 15, 20))).toBeUndefined();
        expect(fall(channel("landing_pages", "Landing pages", 0, 19))).toBeUndefined();
    });

    it("names the channel that lost most leads, the first by key when two lost the same", () => {
        expect(fall(channel("imported", "Imported", 0, 30), channel("linkedin", "LinkedIn and browser extension", 60, 100))!.why).toContain("LinkedIn");
        expect(fall(channel("netjana", "NetJana", 0, 30), channel("imported", "Imported", 0, 30))!.why).toContain("Imported");
        const link = fall(channel("imported", "Imported", 0, 30), channel("linkedin", "LinkedIn and browser extension", 60, 100))!.href;
        expect(link).toBe("/analytics/channels?from=2026-12-13T18%3A30%3A00.000Z&to=2026-12-20T18%3A30%3A00.000Z");
    });

    it("does not call leads without a known source a channel", () => {
        expect(fall(channel("not_recorded", "Not recorded", 0, 90), channel("other", "Other", 0, 90))).toBeUndefined();
    });
});

describe("behind on the meeting goal", () => {
    it("fires when the pace says behind", () => {
        expect(find("meeting_goal_behind", now({ meetingGoal: goal(20, 4, 3) }))).toMatchObject({
            what: "Book 3 more meetings to get back on pace this month",
            why: "Right now 4 meetings are booked this month, against a goal of 20.",
            worth: { value: 3, unit: "meetings" }, href: "/calendar",
        });
    });

    it("stays quiet on pace, without a goal, and when an older week is shown", () => {
        expect(find("meeting_goal_behind", now({ meetingGoal: goal(20, 14, 0) }))).toBeUndefined();
        expect(find("meeting_goal_behind", facts())).toBeUndefined();
        expect(find("meeting_goal_behind", facts({ rightNow: null }))).toBeUndefined();
    });
});

describe("cost rising", () => {
    type Side = { spend: number | null; leads: number; coveredDays?: number };
    /** Spend in whole units; the report holds the smallest one. */
    const side = ({ spend, leads, coveredDays = 7 }: Side) => ({
        spend: spend === null ? null : spend * 100, isPart: false, coveredDays, days: 7, leads, meetings: 0,
        costPerLead: spend === null || leads === 0 ? null : Math.round((spend * 100) / leads), costPerMeeting: null,
    });
    const line = (current: Side, previous: Side, over: Partial<PulseFacts["spend"]["lines"][number]> = {}) =>
        ({ channel: "meta_ads" as const, label: "Facebook and Instagram ads", currency: "INR", current: side(current), previous: side(previous), ...over });
    const cost = (...lines: PulseFacts["spend"]["lines"]) => find("cost_rising", facts({ spend: { hasSpend: true, lines } }));

    it("fires with both numbers of both weeks, sized by what the week's leads cost above the earlier cost", () => {
        // 3,000 over 20 leads is 150 each; before, 2,500 over 25 was 100. 20 leads at 100 would have cost 2,000.
        expect(cost(line({ spend: 3000, leads: 20 }, { spend: 2500, leads: 25 }))).toEqual({
            key: "cost_rising",
            what: "Check your spend on Facebook and Instagram ads before you add more",
            why: "Facebook and Instagram ads: a new lead cost 150 INR, up from 100 INR. Spend was 3,000 INR, up from 2,500 INR.",
            worth: { value: 1000, unit: "INR", how: "above the earlier cost per lead, for the week's 20 new leads" },
            href: "/analytics/channels?from=2026-12-13T18%3A30%3A00.000Z&to=2026-12-20T18%3A30%3A00.000Z",
        });
    });

    it("fires when both are exactly 20% higher, and not when either is just under", () => {
        // 2,400 against 2,000 is 20% more spend; over 20 leads each, 20% more a lead.
        expect(cost(line({ spend: 2400, leads: 20 }, { spend: 2000, leads: 20 }))).toBeDefined();
        expect(cost(line({ spend: 2399.99, leads: 19 }, { spend: 2000, leads: 20 }))).toBeUndefined(); // only the cost per lead
        expect(cost(line({ spend: 2400, leads: 21 }, { spend: 2000, leads: 20 }))).toBeUndefined(); // only the spend
        expect(cost(line({ spend: 2400, leads: 40 }, { spend: 2000, leads: 40 }))).toBeDefined();
    });

    it("needs spend entered for every day of both weeks", () => {
        const [now, before] = [{ spend: 3000, leads: 20 }, { spend: 2000, leads: 20 }];
        expect(cost(line({ ...now, coveredDays: 6 }, before))).toBeUndefined();
        expect(cost(line(now, { ...before, coveredDays: 6 }))).toBeUndefined();
        expect(cost(line(now, { spend: null, leads: 20, coveredDays: 0 }))).toBeUndefined();
        expect(cost(line({ spend: null, leads: 20, coveredDays: 0 }, before))).toBeUndefined();
    });

    it("needs 20 new leads the week before and one in the week, and never divides by zero", () => {
        expect(cost(line({ spend: 3000, leads: 1 }, { spend: 2000, leads: 20 }))!.worth!.how).toBe("above the earlier cost per lead, for the week's 1 new lead");
        expect(cost(line({ spend: 3000, leads: 1 }, { spend: 2000, leads: 19 }))).toBeUndefined();
        expect(cost(line({ spend: 3000, leads: 0 }, { spend: 2000, leads: 20 }))).toBeUndefined();
        expect(cost(line({ spend: 3000, leads: 20 }, { spend: 0, leads: 20 }))).toBeUndefined(); // a share so small that it rounds to nothing
    });

    it("names the line whose cost per lead rose most, the first by key and then currency when two rose the same", () => {
        const before = { spend: 2000, leads: 20 };
        const [some, more] = [{ spend: 3000, leads: 20 }, { spend: 4000, leads: 20 }];
        const linkedIn = { channel: "linkedin" as const, label: "LinkedIn and browser extension" };
        expect(cost(line(some, before), line(more, before, linkedIn))!.why).toContain("LinkedIn");
        expect(cost(line(more, before), line(some, before, linkedIn))!.why).toContain("Facebook");
        expect(cost(line(some, before), line(some, before, linkedIn))!.why).toContain("LinkedIn");
        expect(cost(line(some, before, { currency: "USD" }), line(some, before))!.worth!.unit).toBe("INR");
    });

    it("never adds two currencies: each alone is under the limit", () => {
        const small = line({ spend: 2300, leads: 20 }, { spend: 2000, leads: 20 });
        expect(cost(small, { ...small, currency: "USD" })).toBeUndefined();
        const one = cost(line({ spend: 3000, leads: 20 }, { spend: 2000, leads: 20 }), line({ spend: 900, leads: 20 }, { spend: 500, leads: 20 }, { currency: "USD" }))!;
        expect(one.why).toBe("Facebook and Instagram ads: a new lead cost 45 USD, up from 25 USD. Spend was 900 USD, up from 500 USD.");
        expect(one.worth).toMatchObject({ value: 400, unit: "USD" });
    });

    it("has no size when the money is too small for the older page to word", () => {
        expect(cost(line({ spend: 3.4, leads: 20 }, { spend: 2, leads: 20 }))!.worth).toBeNull();
        expect(cost(line({ spend: 3.5, leads: 20 }, { spend: 2, leads: 20 }))!.worth).toMatchObject({ value: 1.5 });
    });

    it("compares this week so far with the same days of last week, and an older week with the one before it", () => {
        const days = { coveredDays: 4, days: 4 };
        const short = line({ spend: 3000, leads: 20 }, { spend: 2000, leads: 20 });
        const soFar = { ...short, current: { ...short.current, ...days }, previous: { ...short.previous, ...days } };
        expect(cost(soFar)).toBeDefined();
        expect(find("cost_rising", facts({ rightNow: null, spend: { hasSpend: true, lines: [short] } }))).toBeDefined();
        expect(cost()).toBeUndefined();
    });
});

describe("win rate falling", () => {
    const closed = (won: number, lost: number): NonNullable<PulseFacts["deals"]["closed"]> =>
        ({ from: at("2026-09-21"), to: at("2026-12-21"), won, lost, winRate: null, reasons: [{ key: "NOT_GIVEN", label: "Not given", count: lost }], medianDaysToWin: null, undated: { won: 0, lost: 0 } });
    const before = (won: number, lost: number, leads = { current: 100, previous: 100 }) => ({ from: at("2026-06-22"), to: at("2026-09-21"), won, lost, leads });
    const rate = (now: PulseFacts["deals"]["closed"], then: PulseFacts["closedBefore"]) => find("win_rate_falling", facts({ deals: { closed: now, stalled: null }, closedBefore: then }));

    it("fires with both rates and both dates, sized by the deals missing at the earlier rate", () => {
        // 20 of 40 was half. Half of 30 is 15, and 6 were won.
        expect(rate(closed(6, 24), before(20, 20, { current: 950, previous: 1000 }))).toEqual({
            key: "win_rate_falling",
            what: "Go through the deals you lost and save why",
            why: `6 of 30 closed deals were won (20%) from 21 ${SEPT} to 20 Dec. From 22 Jun to 20 ${SEPT} it was 20 of 40 (50%). New leads were 950, against 1,000 before.`,
            worth: { value: 9, unit: "deals", how: "fewer deals won than at the earlier win rate" },
            href: "/leads?pipelineState=CLOSED_LOST",
        });
    });

    it("asks for a reason only while a lost deal has none", () => {
        const reasons = [{ key: "PRICE" as const, label: "Price", count: 24 }];
        expect(rate({ ...closed(6, 24), reasons }, before(20, 20))!.what).toBe("Go through the reasons you lost deals");
        expect(rate({ ...closed(6, 25), reasons: [...reasons, { key: "NOT_GIVEN", label: "Not given", count: 1 }] }, before(20, 20))!.what).toBe("Go through the deals you lost and save why");
    });

    it("needs 20 closed deals in both", () => {
        expect(rate(closed(2, 18), before(10, 10))).toBeDefined();
        expect(rate(closed(2, 17), before(10, 10))).toBeUndefined();
        expect(rate(closed(2, 18), before(10, 9))).toBeUndefined();
        expect(rate(closed(0, 0), before(0, 0))).toBeUndefined();
    });

    it("needs the rate to be under 0.8 of the earlier one, not at it", () => {
        // Half before: 40 of 100 is exactly 0.8 of it.
        expect(rate(closed(40, 60), before(50, 50))).toBeUndefined();
        expect(rate(closed(39, 61), before(50, 50))).toBeDefined();
        expect(rate(closed(0, 20), before(0, 20))).toBeUndefined();
    });

    it("needs new leads to be at least 90% of the earlier ones", () => {
        const leads = (current: number, previous: number) => rate(closed(2, 18), before(10, 10, { current, previous }));
        expect(leads(90, 100)).toBeDefined();
        expect(leads(89, 100)).toBeUndefined();
        expect(leads(200, 100)).toBeDefined();
    });

    it("stays quiet for a new team, which has no earlier weeks", () => {
        expect(rate(closed(2, 18), null)).toBeUndefined();
        expect(rate(null, null)).toBeUndefined();
    });

    it("calls one deal a lead, because an older page has no word for one deal", () => {
        // 1 of 20 was won, now none of 20: one fewer. None of 30: one and a half.
        expect(rate(closed(0, 20), before(1, 19))!.worth).toMatchObject({ value: 1, unit: "leads" });
        expect(rate(closed(0, 30), before(1, 19))!.worth).toMatchObject({ value: 1.5, unit: "deals" });
    });

    it("gives the times when the week is not over, and works for an older week", () => {
        const now = { ...closed(6, 24), from: at("2026-09-28"), to: new Date("2026-12-24T14:15:00+05:30") };
        const then = { ...before(20, 20), from: new Date("2026-07-02T09:45:00+05:30"), to: at("2026-09-28") };
        expect(rate(now, then)!.why).toContain(`from 28 ${SEPT} to 24 Dec, 2:15 pm. From 2 Jul, 9:45 am to 27 ${SEPT} it was`);
        expect(find("win_rate_falling", facts({ rightNow: null, deals: { closed: now, stalled: null }, closedBefore: then }))).toBeDefined();
    });
});

describe("stalled deals", () => {
    const stalled = (count: number, value: number, withoutValue: number, days = 96) =>
        find("stalled_deals", facts({ deals: { closed: null, stalled: { count, value, withoutValue, longest: [{ id: "a", name: "Asha Rao", days, value: null }] } } }));

    it("fires on any, sized by their deal value and how many have none", () => {
        expect(stalled(5, 12500, 2)).toEqual({
            key: "stalled_deals",
            what: "Follow up on the 5 deals that have stalled",
            why: "Right now 5 open deals have been in the same stage for 14 days or more, with no message, call or meeting in the last 14 days. The longest has been there for 96 days.",
            worth: { value: 12500, unit: "in deal value", how: "not won yet; 2 of the 5 have no value" },
            href: "/pipeline",
        });
        expect(stalled(5, 12500, 1)!.worth!.how).toBe("not won yet; 1 of the 5 has no value");
        expect(stalled(5, 12500, 0)!.worth!.how).toBe("not won yet");
    });

    it("words one deal as one", () => {
        expect(stalled(1, 900, 0, 14)).toMatchObject({
            what: "Follow up on the deal that has stalled",
            why: "Right now 1 open deal has been in the same stage for 14 days, with no message, call or meeting in the last 14 days.",
        });
    });

    it("counts the deals when none has a value, and calls one deal a lead", () => {
        expect(stalled(5, 0, 5)!.worth).toEqual({ value: 5, unit: "deals", how: "not won yet, with no deal value entered" });
        expect(stalled(1, 0, 1)!.worth).toEqual({ value: 1, unit: "leads", how: "not won yet, with no deal value entered" });
    });

    it("counts the deals when the value is too small for the older page to word", () => {
        expect(stalled(3, 1, 2)!.worth).toEqual({ value: 3, unit: "deals", how: "not won yet, with a deal value of 1 together" });
        expect(stalled(3, 2, 2)!.worth).toMatchObject({ value: 2, unit: "in deal value" });
    });

    it("stays quiet with none, and when an older week is shown", () => {
        expect(stalled(0, 0, 0)).toBeUndefined();
        expect(find("stalled_deals", facts())).toBeUndefined();
    });
});

describe("one product carries sales", () => {
    const product = (name: string, revenue: number, paidOrders = 1) => ({ id: name, name, revenue: { current: revenue * 100, previous: 0 }, paidOrders });
    const currency = (code: string, paidOrders: number, total: number, ...top: ReturnType<typeof product>[]): PulseFacts["sales"]["currencies"][number] =>
        ({ currency: code, revenue: { current: total * 100, previous: 0 }, paidOrders: { current: paidOrders, previous: 0 }, refunded: { current: 0, previous: 0 }, top, bottom: [] });
    const sales = (products: number, ...currencies: PulseFacts["sales"]["currencies"]) =>
        find("one_product_carries_sales", facts({ sales: { ...facts().sales, products, currencies } }));

    it("fires with the dates, the product's part and the total, sized by its net revenue", () => {
        expect(sales(2, currency("INR", 12, 10_000, product("Course", 8400), product("Guide", 1600)))).toEqual({
            key: "one_product_carries_sales",
            what: 'Promote another product next to "Course"',
            why: 'From 23 Nov to 20 Dec, "Course" brought in 8,400 INR of the 10,000 INR net revenue (84%). There were 12 paid orders in INR.',
            worth: { value: 8400, unit: "INR", how: "net revenue from that product in those four weeks" },
            href: "/analytics/products?from=2026-11-22T18%3A30%3A00.000Z&to=2026-12-20T18%3A30%3A00.000Z",
        });
    });

    it("needs more than 70% of net revenue, not 70%", () => {
        expect(sales(2, currency("INR", 12, 1000, product("Course", 700), product("Guide", 300)))).toBeUndefined();
        expect(sales(2, currency("INR", 12, 1000, product("Course", 700.01), product("Guide", 299.99)))).toBeDefined();
    });

    it("needs 10 paid orders in that currency, and a second product to sell", () => {
        const [course, guide] = [product("Course", 900), product("Guide", 100)];
        expect(sales(2, currency("INR", 10, 1000, course, guide))).toBeDefined();
        expect(sales(2, currency("INR", 9, 1000, course, guide))).toBeUndefined();
        expect(sales(2, currency("INR", 10, 900, course))).toBeDefined(); // the other product did not sell
        expect(sales(1, currency("INR", 10, 900, course))).toBeUndefined();
    });

    it("stays quiet with no sales, or nothing but free or fully refunded orders", () => {
        expect(sales(2)).toBeUndefined();
        expect(sales(2, currency("INR", 0, 0))).toBeUndefined();
        expect(sales(2, currency("INR", 12, 0, product("Course", 0), product("Guide", 0)))).toBeUndefined();
    });

    it("never adds two currencies, and names the one with most paid orders of those it is true for", () => {
        // The report's own order: most paid orders first.
        const [inr, usd] = [currency("INR", 30, 1000, product("Course", 800)), currency("USD", 12, 90_000, product("Guide", 89_000))];
        expect(sales(2, inr, usd)!.worth).toMatchObject({ value: 800, unit: "INR" });
        const even = currency("INR", 30, 1000, product("Course", 500), product("Guide", 500));
        expect(sales(2, even, usd)!.worth).toMatchObject({ value: 89_000, unit: "USD" });
        expect(sales(2, currency("INR", 9, 1000, product("Course", 900)), currency("USD", 9, 1000, product("Course", 900)))).toBeUndefined();
    });

    it("keeps a long name, or one over several lines, short and on one line", () => {
        const long = sales(2, currency("INR", 12, 1000, product(`  A\n name  ${"x".repeat(500)}`, 900)))!;
        expect(long.what).toBe(`Promote another product next to "A name ${"x".repeat(52)}…"`);
        expect(long.why).not.toContain("x".repeat(53));
        expect(sales(2, currency("INR", 12, 1000, product("y".repeat(60), 900)))!.what).toContain(`"${"y".repeat(60)}"`);
        expect(sales(2, currency("INR", 12, 1000, product("🎓".repeat(61), 900)))!.what).toContain(`"${"🎓".repeat(59)}…"`);
    });

    it("has no size when the money is too small for the older page to word", () => {
        expect(sales(2, currency("INR", 12, 1.4, product("Course", 1.4)))!.worth).toBeNull();
        expect(sales(2, currency("INR", 12, 1.5, product("Course", 1.5)))!.worth).toMatchObject({ value: 1.5 });
    });

    it("works for an older week", () => {
        const currencies = [currency("INR", 12, 1000, product("Course", 900))];
        expect(find("one_product_carries_sales", facts({ rightNow: null, sales: { ...facts().sales, products: 2, currencies } }))).toBeDefined();
    });
});

describe("reply mood dropping", () => {
    const week = (interested: number, total: number, soFar = false) =>
        ({ from: at("2026-12-14"), to: at("2026-12-21"), soFar, total, away: 0, rates: null, counts: { interested, question: 0, notInterested: total - interested, askedToStop: 0, notRead: 0 } });
    const mood = (...replyMood: PulseFacts["replyMood"]) => find("reply_mood_dropping", facts({ replyMood }));

    it("fires with both shares, sized by the interested replies missing at the earlier share", () => {
        // 20 of 40 was half. Half of 30 is 15, and 6 were interested.
        expect(mood(week(6, 30), week(20, 40))).toEqual({
            key: "reply_mood_dropping",
            what: "Read the week's replies before you send more messages",
            why: "6 of 30 replies on email, Instagram and Facebook were interested (20%). The week before it was 20 of 40 (50%).",
            worth: { value: 9, unit: "replies", how: "fewer interested replies than at the earlier share" },
            href: "/inbox",
        });
    });

    it("needs 20 replies in both weeks", () => {
        expect(mood(week(2, 20), week(10, 20))).toBeDefined();
        expect(mood(week(2, 19), week(10, 20))).toBeUndefined();
        expect(mood(week(2, 20), week(10, 19))).toBeUndefined();
        expect(mood(week(0, 0), week(0, 0))).toBeUndefined();
    });

    it("needs the share to be under 0.8 of the one before, not at it", () => {
        expect(mood(week(40, 100), week(50, 100))).toBeUndefined();
        expect(mood(week(39, 100), week(50, 100))).toBeDefined();
        expect(mood(week(0, 20), week(0, 20))).toBeUndefined();
    });

    it("stays quiet for this week so far, and for a team whose first week this is", () => {
        expect(mood(week(2, 20, true), week(10, 20))).toBeUndefined();
        expect(mood(week(2, 20))).toBeUndefined();
        expect(mood()).toBeUndefined();
    });

    it("compares only the week shown with the one before it, also in an older week", () => {
        expect(mood(week(10, 20), week(10, 20), week(20, 20))).toBeUndefined();
        expect(find("reply_mood_dropping", facts({ rightNow: null, replyMood: [week(2, 20), week(10, 20)] }))).toBeDefined();
    });
});

describe("actionsFor", () => {
    // Every rule at once. In meetings: the drop-off is 10, the leads not contacted 3 and the goal 3.
    const spent = (spend: number) => ({ spend, isPart: false, coveredDays: 7, days: 7, leads: 20, meetings: 0, costPerLead: spend / 20, costPerMeeting: null });
    const closed = { from: at("2026-09-21"), to: at("2026-12-21"), won: 6, lost: 24, winRate: 20, reasons: [{ key: "NOT_GIVEN", label: "Not given", count: 24 }], medianDaysToWin: null, undated: { won: 0, lost: 0 } };
    const stalled = { count: 5, value: 9_000_000, withoutValue: 0, longest: [{ id: "a", name: "a", days: 20, value: null }] };
    const mood = (interested: number) => ({ from: at("2026-12-14"), to: at("2026-12-21"), soFar: false, total: 40, away: 0, rates: null, counts: { interested, question: 0, notInterested: 40 - interested, askedToStop: 0, notRead: 0 } });
    const all = facts({
        notContacted: 12,
        steps: { current: steps(80, 60, 10, 5, 2), usual: USUAL },
        channels: [channel("imported", "Imported", 0, 30)],
        rightNow: { repliesWaiting: 5, whatsAppWaiting: 0, olderNotContacted: 0, hasMailbox: true, meetingGoal: goal(20, 4, 3) },
        spend: { hasSpend: true, lines: [{ channel: "meta_ads", label: "Ads", currency: "INR", current: spent(300_000), previous: spent(200_000) }] },
        sales: { ...facts().sales, products: 2, currencies: [{ currency: "INR", revenue: { current: 100_000, previous: 0 }, paidOrders: { current: 10, previous: 0 }, refunded: { current: 0, previous: 0 }, top: [{ id: "a", name: "a", revenue: { current: 90_000, previous: 0 }, paidOrders: 10 }], bottom: [] }] },
        deals: { closed, stalled },
        closedBefore: { from: at("2026-06-22"), to: at("2026-09-21"), won: 20, lost: 20, leads: { current: 9, previous: 9 } },
        replyMood: [mood(4), mood(20)],
    });
    // What makes each rule stay quiet.
    const off: Record<PulseAction["key"], (f: PulseFacts) => PulseFacts> = {
        replies_waiting: (f) => ({ ...f, rightNow: { ...f.rightNow!, repliesWaiting: 0 } }),
        stalled_deals: (f) => ({ ...f, deals: { ...f.deals, stalled: null } }),
        leads_not_contacted: (f) => ({ ...f, notContacted: 0 }),
        biggest_drop_off: (f) => ({ ...f, steps: { ...f.steps, current: steps(80, 80, 40, 20, 10) } }),
        meeting_goal_behind: (f) => ({ ...f, rightNow: { ...f.rightNow!, meetingGoal: goal(20, 9, 0) } }),
        win_rate_falling: (f) => ({ ...f, closedBefore: null }),
        cost_rising: (f) => ({ ...f, spend: { hasSpend: true, lines: [] } }),
        reply_mood_dropping: (f) => ({ ...f, replyMood: [] }),
        channel_falling: (f) => ({ ...f, channels: [] }),
        one_product_carries_sales: (f) => ({ ...f, sales: { ...f.sales, products: 1 } }),
    };
    type Key = PulseAction["key"];
    const keys = (f: PulseFacts) => actionsFor(f).map(({ key }) => key);
    const without = (...quiet: Key[]) => keys(quiet.reduce((f, key) => off[key](f), all));
    const only = (...firing: Key[]) => without(...(Object.keys(off) as Key[]).filter((key) => !firing.includes(key)));
    const EVERY = Object.keys(off) as Key[];

    it("can fire each of the ten rules alone, so nothing below is quiet by accident", () => {
        for (const key of EVERY) expect(only(key), key).toEqual([key]);
    });

    it("shows one from each group when all ten fire: people waiting, meetings to book, warning signs", () => {
        expect(keys(all)).toEqual(["replies_waiting", "biggest_drop_off", "win_rate_falling"]);
    });

    it("puts replies before stalled deals, however much those are worth", () => {
        expect(only("stalled_deals", "replies_waiting")).toEqual(["replies_waiting", "stalled_deals"]);
        expect(without("replies_waiting")[0]).toBe("stalled_deals");
    });

    it("orders meetings to book by their size in meetings, the first by key when two are the same", () => {
        const three = ["leads_not_contacted", "biggest_drop_off", "meeting_goal_behind"] as const;
        expect(only(...three)).toEqual(["biggest_drop_off", "leads_not_contacted", "meeting_goal_behind"]);
        const least = (notContacted: number) => actionsFor({ ...facts(), notContacted, steps: all.steps, rightNow: { ...all.rightNow!, repliesWaiting: 0 } }).map(({ key }) => key);
        expect(least(8)).toEqual(["biggest_drop_off", "meeting_goal_behind", "leads_not_contacted"]); // 10, 3 and 2
        expect(least(40)).toEqual(["biggest_drop_off", "leads_not_contacted", "meeting_goal_behind"]); // 10, 10 and 3
        expect(least(41)[0]).toBe("leads_not_contacted");
        expect(least(16)).toEqual(["biggest_drop_off", "leads_not_contacted", "meeting_goal_behind"]); // 10, 4 and 3
    });

    it("puts what is not sized in meetings after them, leads not contacted before the drop-off", () => {
        const noRate = steps(30, 19, 19, 10); // too few contacted for a size
        const goalToo = facts({ notContacted: 12, steps: { current: steps(30, 18), usual: noRate }, rightNow: { ...all.rightNow!, repliesWaiting: 0 } });
        expect(keys(goalToo)).toEqual(["meeting_goal_behind", "leads_not_contacted"]);
        // Many replies usual, but none of those leads ever booked: neither has a size.
        const both = facts({ notContacted: 12, steps: { current: steps(80, 60, 10), usual: steps(100, 80, 40) } });
        expect(actionsFor(both).map(({ key, worth }) => [key, worth])).toEqual([["leads_not_contacted", null], ["biggest_drop_off", null]]);
        // Lost after the meeting: sized in leads, so after the goal.
        const won = facts({ steps: { current: steps(40, 40, 40, 40, 5), usual: steps(100, 100, 100, 100, 50) }, rightNow: { ...all.rightNow!, repliesWaiting: 0 } });
        expect(actionsFor(won).map(({ key, worth }) => [key, worth!.unit])).toEqual([["meeting_goal_behind", "meetings"], ["biggest_drop_off", "leads"]]);
    });

    it("orders the warning signs: win rate, cost, reply mood, channel, product", () => {
        const signs = ["win_rate_falling", "cost_rising", "reply_mood_dropping", "channel_falling", "one_product_carries_sales"] as const;
        expect(only(...signs)).toEqual(signs.slice(0, 3));
        expect(only(...signs.slice(1))).toEqual(signs.slice(1, 4));
        expect(only(...signs.slice(2))).toEqual(signs.slice(2));
    });

    it("gives a place that a group leaves empty to the next of the first group, then the second, then the third", () => {
        const people = ["replies_waiting", "stalled_deals"] as const;
        const meetings = ["biggest_drop_off", "leads_not_contacted", "meeting_goal_behind"] as const;
        const signs = ["win_rate_falling", "cost_rising", "reply_mood_dropping"] as const;
        // No warning signs: the second of people waiting, not of meetings.
        expect(only(...people, ...meetings)).toEqual([...people, "biggest_drop_off"]);
        // No meetings to book: again people waiting, shown in group order.
        expect(only(...people, ...signs)).toEqual([...people, "win_rate_falling"]);
        // Nobody waiting: the second of meetings.
        expect(only(...meetings, ...signs)).toEqual(["biggest_drop_off", "leads_not_contacted", "win_rate_falling"]);
        // One person waiting and no warning signs: people have no second, so meetings.
        expect(only("replies_waiting", ...meetings)).toEqual(["replies_waiting", "biggest_drop_off", "leads_not_contacted"]);
        // One in each of the first two groups at most: the rest goes to the third.
        expect(only("stalled_deals", ...signs)).toEqual(["stalled_deals", "win_rate_falling", "cost_rising"]);
        expect(only("meeting_goal_behind", ...signs)).toEqual(["meeting_goal_behind", "win_rate_falling", "cost_rising"]);
        // Two groups empty.
        expect(only(...people)).toEqual([...people]);
        expect(only(...meetings)).toEqual([...meetings]);
        expect(only(...signs)).toEqual([...signs]);
    });

    it("never gives more than three or one twice, and always takes from every group that has one, for every mix of rules", () => {
        const groupOf = (key: Key) => (["replies_waiting", "stalled_deals"].includes(key) ? 1 : ["leads_not_contacted", "biggest_drop_off", "meeting_goal_behind"].includes(key) ? 2 : 3);
        for (let mix = 0; mix < 2 ** EVERY.length; mix++) {
            const firing = EVERY.filter((_, index) => mix & (1 << index));
            const shown = only(...firing);
            expect(shown).toHaveLength(Math.min(3, firing.length));
            expect(new Set(shown).size).toBe(shown.length);
            expect(shown.every((key) => firing.includes(key))).toBe(true);
            expect(new Set(shown.map(groupOf))).toEqual(new Set(firing.map(groupOf)));
            expect(shown.map(groupOf)).toEqual(shown.map(groupOf).sort());
        }
    });

    it("gives none in a quiet week, and the same ones for the same numbers", () => {
        expect(actionsFor(facts())).toEqual([]);
        expect(actionsFor(all)).toEqual(actionsFor(structuredClone(all)));
    });
});

describe("the size of a new action, in words", () => {
    /** sizeText as it was before these actions. The API goes live hours before the page, which prints its answers with this. */
    function oldSizeText(worth: { value: number; unit: string; how: string } | null): string {
        if (!worth) return "Too early to size";
        const { value, unit, how } = worth;
        const one = ({ meetings: "meeting", replies: "reply", leads: "lead" } as Record<string, string>)[unit];
        const whole = Math.round(value);
        const size = value < 1 ? `less than 1 ${one}`
            : `${Number.isInteger(value) ? "" : "about "}${whole.toLocaleString("en-US")} ${whole === 1 ? one : unit}`;
        return `Size: ${size} (${how})`;
    }
    const closed = (won: number, lost: number) =>
        ({ from: at("2026-09-21"), to: at("2026-12-21"), won, lost, winRate: null, reasons: [{ key: "NOT_GIVEN", label: "Not given", count: lost }], medianDaysToWin: null, undated: { won: 0, lost: 0 } });
    const spent = (spend: number) => ({ spend, isPart: false, coveredDays: 7, days: 7, leads: 20, meetings: 0, costPerLead: spend / 20, costPerMeeting: null });
    const sizes: Array<[string, PulseAction["key"], Partial<PulseFacts>, string]> = [
        ...([[200, 340, "Too early to size"], [200, 350, "Size: about 2 INR ("], [200_000, 325_050, "Size: about 1,251 INR ("], [200_000, 300_000, "Size: 1,000 INR ("]] as const).map(([before, now, text]): typeof sizes[number] =>
            [`spend ${before} to ${now}`, "cost_rising", { spend: { hasSpend: true, lines: [{ channel: "meta_ads", label: "Ads", currency: "INR", current: spent(now), previous: spent(before) }] } }, text]),
        // 0.2, 1, 1.5 and 9 deals missing.
        ...([[20, 1, 100, "Size: less than 1 lead (fewer deals won"], [20, 1, 20, "Size: 1 lead ("], [30, 1, 20, "Size: about 2 deals ("], [90, 2, 20, "Size: 9 deals ("]] as const).map(([lost, won, of, text]): typeof sizes[number] =>
            [`${won} of ${of} to 0 of ${lost}`, "win_rate_falling", { deals: { closed: closed(0, lost), stalled: null }, closedBefore: { from: at("2026-06-22"), to: at("2026-09-21"), won, lost: of - won, leads: { current: 9, previous: 9 } } }, text]),
        ...([[1, 0, "Size: 1 lead (not won yet"], [2, 0, "Size: 2 deals ("], [1, 0.4, "Size: 1 lead (not won yet, with a deal value of 0.4 together)"], [3, 1, "Size: 3 deals ("], [1, 1.4, "Size: 1 lead ("], [1, 2, "Size: 2 in deal value (not won yet)"], [4, 12_500.5, "Size: about 12,501 in deal value ("]] as const).map(([count, value, text]): typeof sizes[number] =>
            [`${count} deals worth ${value}`, "stalled_deals", { deals: { closed: null, stalled: { count, value, withoutValue: value === 0 ? count : 0, longest: [{ id: "a", name: "a", days: 20, value: null }] } } }, text]),
        ...([[40, "Too early to size"], [100, "Too early to size"], [140, "Too early to size"], [200, "Size: 2 INR ("], [840_000, "Size: 8,400 INR ("]] as const).map(([amount, text]): typeof sizes[number] =>
            [`a product with ${amount}`, "one_product_carries_sales", { sales: { ...facts().sales, products: 2, currencies: [{ currency: "INR", revenue: { current: amount, previous: 0 }, paidOrders: { current: 10, previous: 0 }, refunded: { current: 0, previous: 0 }, top: [{ id: "a", name: "a", revenue: { current: amount, previous: 0 }, paidOrders: 10 }], bottom: [] }] } }, text]),
    ];

    it.each(sizes)("reads the same on the older page and on this one: %s", (_, key, over, text) => {
        const { worth } = find(key, facts(over))!;
        expect(oldSizeText(worth)).toContain(text);
        expect(oldSizeText(worth)).not.toMatch(/undefined|NaN/);
        expect(sizeText(worth)).toBe(oldSizeText(worth));
    });

    it("this page would word any size, also of a unit it does not know", () => {
        const say = (value: number, unit: string) => sizeText({ value, unit, how: "x" });
        expect([say(1, "deals"), say(0.4, "deals"), say(1, "INR"), say(0.4, "INR"), say(1, "in deal value"), say(1, "replies")])
            .toEqual(["Size: 1 deal (x)", "Size: less than 1 deal (x)", "Size: 1 INR (x)", "Size: less than 1 INR (x)", "Size: 1 in deal value (x)", "Size: 1 reply (x)"]);
    });
});

describe("headlineFor", () => {
    const say = (current: Partial<WeekNumbers>, previous: Partial<WeekNumbers>) => headlineFor({ current: { ...QUIET, ...current }, previous: { ...QUIET, ...previous } });

    it.each([
        [{ leads: 64, meetings: 3 }, { leads: 40, meetings: 6 }, "More leads came in, but fewer meetings were booked: 64 new leads, up from 40, and 3 meetings, down from 6."],
        [{ leads: 40, meetings: 6 }, { leads: 64, meetings: 1 }, "Fewer leads came in, but more meetings were booked: 40 new leads, down from 64, and 6 meetings, up from 1."],
        [{ leads: 2, meetings: 2 }, { leads: 1, meetings: 1 }, "More leads came in and more meetings were booked: 2 new leads, up from 1, and 2 meetings, up from 1."],
        [{ leads: 1, meetings: 1 }, { leads: 2, meetings: 2 }, "Fewer leads came in and fewer meetings were booked: 1 new lead, down from 2, and 1 meeting, down from 2."],
        [{ leads: 2, meetings: 1 }, { leads: 1, meetings: 1 }, "More leads came in and meetings stayed the same: 2 new leads, up from 1, and 1 meeting, the same as before."],
        [{ leads: 1, meetings: 0 }, { leads: 2, meetings: 0 }, "Fewer leads came in and meetings stayed the same: 1 new lead, down from 2, and 0 meetings, the same as before."],
        [{ leads: 5, meetings: 2 }, { leads: 5, meetings: 1 }, "New leads stayed the same and more meetings were booked: 5 new leads, the same as before, and 2 meetings, up from 1."],
        [{ leads: 5, meetings: 1 }, { leads: 5, meetings: 2 }, "New leads stayed the same and fewer meetings were booked: 5 new leads, the same as before, and 1 meeting, down from 2."],
        [{ leads: 5, won: 2 }, { leads: 5, won: 1 }, "New leads and meetings stayed the same, and more deals were won: 2 deals won, up from 1."],
        [{ leads: 5, replies: 1 }, { leads: 5, replies: 2 }, "New leads and meetings stayed the same, and fewer leads replied: 1 lead replied, down from 2."],
        [{ leads: 5, replies: 2 }, { leads: 5, replies: 2 }, "The same as the week before: 5 new leads, 2 leads replied, 0 meetings and 0 deals won."],
        [{}, { leads: 3, won: 1 }, "Nothing new was recorded: 0 new leads, down from 3, and 0 deals won, down from 1."],
        [{}, {}, "Nothing was recorded in either week: no new leads, replies, meetings or wins."],
    ])("%j against %j", (current, previous, sentence) => {
        expect(say(current, previous)).toBe(sentence);
    });
});

describe("funnelFor", () => {
    it("gives each step's share of the step before, beside its four-week average", () => {
        expect(funnelFor({ current: steps(70, 60, 10, 5, 2), usual: USUAL })).toEqual([
            { key: "leads", label: "New leads", count: 70, percent: null, usualPercent: null, losesMost: false },
            { key: "contacted", label: "Contacted", count: 60, percent: 85.7, usualPercent: 80, losesMost: false },
            { key: "replied", label: "Replied", count: 10, percent: 16.7, usualPercent: 50, losesMost: true },
            { key: "meetings", label: "Meeting booked", count: 5, percent: null, usualPercent: 50, losesMost: false },
            { key: "won", label: "Won", count: 2, percent: null, usualPercent: 50, losesMost: false },
        ]);
    });

    it("marks no step under 20 leads, or when none is lost", () => {
        const marked = (current: Steps) => funnelFor({ current, usual: USUAL }).filter((step) => step.losesMost).map((step) => step.key);
        expect(marked(steps(19, 0))).toEqual([]);
        expect(marked(steps(20, 0))).toEqual(["contacted"]);
        expect(marked(steps(20, 20, 20, 20, 20))).toEqual([]);
        expect(marked(steps(30, 20, 10))).toEqual(["contacted"]); // a tie goes to the earlier step
    });
});

describe("notSeen", () => {
    it("says nothing at all when nothing is missing, so a team with no ads and no spend gets no line about them", () => {
        expect(notSeen(now({ meetingGoal: goal(20, 4, 0) }))).toEqual([]);
        expect(notSeen(facts({ rightNow: null }))).toEqual([]);
    });

    describe("ad spend", () => {
        const NONE = "No ad spend is entered for the week shown, so we cannot say what its leads cost. You can add it on the Channels page.";
        const some = (names: string) => `Ad spend for ${names} is entered for only some days of the two weeks, so its cost per lead is not compared.`;
        const side = (coveredDays: number) => ({ spend: coveredDays ? 100 : null, isPart: false, coveredDays, days: 7, leads: 5, meetings: 0, costPerLead: null, costPerMeeting: null });
        const line = (now: number, before: number, over: Partial<PulseFacts["spend"]["lines"][number]> = {}) =>
            ({ channel: "meta_ads" as const, label: "Facebook and Instagram ads", currency: "INR", current: side(now), previous: side(before), ...over });
        const say = (lines: PulseFacts["spend"]["lines"], over: Partial<PulseFacts> = {}) => notSeen(facts({ rightNow: null, spend: { hasSpend: true, lines }, ...over }));
        const ads = (current: number, previous = 0) => [channel("meta_ads", "Facebook and Instagram ads", current, previous)];

        it("is missing for the week when the team has ads leads in it, or has entered spend before", () => {
            expect(say([])).toEqual([NONE]);
            expect(say([line(0, 7)])).toEqual([NONE]);
            expect(say([], { channels: ads(1), spend: { hasSpend: false, lines: [] } })).toEqual([NONE]);
            expect(say([], { channels: ads(0, 9), spend: { hasSpend: false, lines: [] } })).toEqual([]);
        });

        it("is missing for the ads when only other channels have spend", () => {
            const adsMissing = "No ad spend is entered for Facebook and Instagram ads in the week shown, so we cannot say what its leads cost. You can add it on the Channels page.";
            const pages = line(7, 7, { channel: "landing_pages", label: "Landing pages" });
            expect(say([pages], { channels: ads(1) })).toEqual([adsMissing]);
            expect(say([{ ...pages, current: side(6) }], { channels: ads(1) })).toEqual([adsMissing, some("Landing pages (INR)")]);
            expect(say([pages], { channels: ads(0, 9) })).toEqual([]);
            expect(say([pages, line(7, 7)], { channels: ads(1) })).toEqual([]);
            // Spend only in the week before is already a gap.
            expect(say([pages, line(0, 7)], { channels: ads(1) })).toEqual([some("Facebook and Instagram ads (INR)")]);
        });

        it("is not compared when only some days have it, in either week", () => {
            expect(say([line(7, 7)])).toEqual([]);
            expect(say([line(6, 7)])).toEqual([some("Facebook and Instagram ads (INR)")]);
            expect(say([line(7, 6)])).toEqual([some("Facebook and Instagram ads (INR)")]);
            expect(say([line(7, 0)])).toEqual([some("Facebook and Instagram ads (INR)")]);
        });

        it("names only the lines it is true for, each currency on its own", () => {
            expect(say([line(7, 7), line(7, 3, { currency: "USD" })])).toEqual([some("Facebook and Instagram ads (USD)")]);
            expect(say([line(0, 7), line(7, 3, { channel: "linkedin", label: "LinkedIn and browser extension", currency: "USD" })]))
                .toEqual([some("Facebook and Instagram ads (INR), LinkedIn and browser extension (USD)")]);
        });
    });

    it("names each thing that is missing", () => {
        const lines = notSeen(facts({
            missing: { undatedWins: 3, callsLogged: 1 },
            channels: [channel("not_recorded", "Not recorded", 4, 0), channel("linkedin", "LinkedIn and browser extension", 0, 2)],
            rightNow: { ...facts().rightNow!, whatsAppWaiting: 2 },
        })).join("\n");
        expect(lines).toContain("3 deals are marked won with no win date, so they are in no week.");
        expect(lines).toContain("1 phone call was logged in the week shown. Calls do not count as contacted or replied here.");
        expect(lines).toContain("4 of the week's new leads have no source recorded, so we cannot say which channel brought them.");
        expect(lines).toContain("LinkedIn outreach and replies count only when your team marks them.");
        expect(lines).toContain("Right now 2 WhatsApp messages have been unread for more than a day. They are not in the replies waiting.");
        expect(lines).toContain("No monthly meeting goal is set, so the pulse cannot say whether you are on pace.");
    });

    it("says nothing about now when an older week is shown", () => {
        const waiting = { ...facts().rightNow!, whatsAppWaiting: 2 };
        expect(notSeen(facts({ rightNow: waiting }))).toHaveLength(2);
        expect(notSeen(facts({ rightNow: null }))).toEqual([]);
    });
});
