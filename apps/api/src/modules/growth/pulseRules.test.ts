import { describe, expect, it } from "vitest";
import { actionsFor, funnelFor, headlineFor, notSeen, type PulseAction, type PulseFacts, type Steps, type WeekNumbers } from "./pulseRules";

const QUIET: WeekNumbers = { leads: 0, replies: 0, meetings: 0, won: 0 };
const steps = (leads = 0, contacted = 0, replied = 0, meetings = 0, won = 0): Steps => ({ leads, contacted, replied, meetings, won });
const channel = (key: string, label: string, current: number, previous: number) =>
    ({ key, label, current: { leads: current }, previous: { leads: previous } }) as unknown as PulseFacts["channels"][number];
const goal = (value: number, booked: number, behindBy: number) =>
    ({ goal: value, booked, pace: { expected: booked + behindBy, onPace: behindBy === 0, behindBy } });

const facts = (over: Partial<PulseFacts> = {}): PulseFacts => ({
    numbers: { current: QUIET, previous: QUIET },
    steps: { current: steps(), usual: steps() },
    channels: [],
    notContacted: 0,
    rightNow: { repliesWaiting: 0, whatsAppWaiting: 0, meetingGoal: { goal: null, booked: 0, pace: null } },
    missing: { undatedWins: 0, callsLogged: 0 },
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

describe("actionsFor", () => {
    const busy = facts({
        notContacted: 12,
        steps: { current: steps(80, 60, 10, 5, 2), usual: USUAL },
        channels: [channel("imported", "Imported", 0, 30)],
        rightNow: { repliesWaiting: 5, whatsAppWaiting: 0, meetingGoal: goal(20, 4, 3) },
    });
    const keys = (over: Partial<PulseFacts> = {}) => actionsFor({ ...busy, ...over }).map((action) => action.key);

    it("gives at most three, meetings first and largest first, equal sizes by key", () => {
        // 10 meetings, then 3 and 3.
        expect(keys()).toEqual(["biggest_drop_off", "leads_not_contacted", "meeting_goal_behind"]);
        expect(keys({ notContacted: 16 })).toEqual(["biggest_drop_off", "leads_not_contacted", "meeting_goal_behind"]);
        expect(keys({ notContacted: 8 })).toEqual(["biggest_drop_off", "meeting_goal_behind", "leads_not_contacted"]);
    });

    it("puts the other sizes after meetings, and what cannot be sized last", () => {
        const noRate = { current: steps(30, 18), usual: steps() };
        expect(keys({ steps: noRate, rightNow: { ...busy.rightNow!, meetingGoal: goal(20, 4, 3) } })).toEqual(["meeting_goal_behind", "replies_waiting", "channel_falling"]);
        expect(keys({ steps: noRate, rightNow: { ...busy.rightNow!, meetingGoal: goal(20, 9, 0) } })).toEqual(["replies_waiting", "channel_falling", "leads_not_contacted"]);
    });

    it("gives none in a quiet week, and the same ones for the same numbers", () => {
        expect(actionsFor(facts())).toEqual([]);
        expect(actionsFor(busy)).toEqual(actionsFor(structuredClone(busy)));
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
    it("always names ad spend, and nothing else that is not true for the team", () => {
        expect(notSeen(now({ meetingGoal: goal(20, 4, 0) }))).toEqual(["Ad spend is not on this page yet. The Channels page shows cost per lead for spend you enter there."]);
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
        expect(notSeen(facts({ rightNow: null }))).toHaveLength(1);
    });
});
