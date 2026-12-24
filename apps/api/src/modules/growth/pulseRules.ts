// What the Growth Pulse says about a week. Pure: the numbers come in already counted (growthPulse.ts), the same numbers
// always give the same words, and nothing here is written by AI. Definitions are in docs/product/METRICS.md.
import type { MeetingPace } from "@/modules/inbox/meetingGoalService";
import type { ChannelReport } from "./channelReport";
import { RATE_MINIMUM, rate } from "./rate";

/** Things that happened in the week, whoever the lead is. */
export type WeekNumbers = { leads: number; replies: number; meetings: number; won: number };
/** New leads, and how many got at least this far. No step is larger than the one before it. */
export type Steps = { leads: number; contacted: number; replied: number; meetings: number; won: number };

export type PulseFacts = {
    numbers: { current: WeekNumbers; previous: WeekNumbers };
    /** `usual` is the four weeks before, added together. */
    steps: { current: Steps; usual: Steps };
    channels: ChannelReport["channels"];
    notContacted: number;
    /** Null when an older week is shown. */
    rightNow: { repliesWaiting: number; whatsAppWaiting: number; meetingGoal: { goal: number | null; booked: number; pace: MeetingPace | null } } | null;
    missing: { undatedWins: number; callsLogged: number };
};

export type PulseAction = {
    key: "leads_not_contacted" | "replies_waiting" | "biggest_drop_off" | "channel_falling" | "meeting_goal_behind";
    what: string;
    why: string;
    /** Null when there is too little to size it with. Meetings are an estimate and can be a fraction. */
    worth: { value: number; unit: "meetings" | "replies" | "leads"; how: string } | null;
    href: string;
};

const ACTIONS_AT_MOST = 3;
// By stage, not status: enriching a lead or adding it to a campaign takes it out of status NEW before anyone contacts it.
const COLD_LEADS = "/leads?pipelineState=COLD";
const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;

const STEPS = [
    { key: "leads", label: "New leads" },
    { key: "contacted", label: "Contacted" },
    { key: "replied", label: "Replied" },
    { key: "meetings", label: "Meeting booked" },
    { key: "won", label: "Won" },
] as const satisfies ReadonlyArray<{ key: keyof Steps; label: string }>;

// Rule 1. Sized with the four weeks before: of the leads contacted then, how many booked a meeting.
function leadsNotContacted({ notContacted, steps: { current, usual } }: PulseFacts): PulseAction | null {
    if (notContacted === 0) return null;
    const canSize = usual.contacted >= RATE_MINIMUM && usual.meetings > 0;
    return {
        key: "leads_not_contacted",
        what: notContacted === 1 ? "Contact the new lead nobody has reached yet" : `Contact the ${plural(notContacted, "new lead")} nobody has reached yet`,
        why: `${notContacted.toLocaleString("en-US")} of the week's ${plural(current.leads, "new lead")} still ${notContacted === 1 ? "has" : "have"} no contact recorded.`,
        worth: canSize
            ? {
                value: (notContacted * usual.meetings) / usual.contacted,
                unit: "meetings",
                how: `${plural(notContacted, "lead")}, at the rate of the four weeks before: ${plural(usual.meetings, "meeting")} from ${usual.contacted.toLocaleString("en-US")} contacted leads`,
            }
            : null,
        href: COLD_LEADS,
    };
}

// Rule 2.
function repliesWaiting({ rightNow }: PulseFacts): PulseAction | null {
    const waiting = rightNow?.repliesWaiting ?? 0;
    if (waiting === 0) return null;
    return {
        key: "replies_waiting",
        what: waiting === 1 ? "Answer the unread reply that has waited more than a day" : `Answer the ${plural(waiting, "unread reply", "unread replies")} that have waited more than a day`,
        why: `Right now ${plural(waiting, "reply is", "replies are")} unread more than 24 hours after ${waiting === 1 ? "it" : "they"} came in.`,
        worth: { value: waiting, unit: "replies", how: "each unread message counts once" },
        href: "/inbox",
    };
}

// Rule 3. What to do about each step, and how to say its numbers.
const DROP_OFF = {
    contacted: { what: "Contact new leads in the week they come in", href: COLD_LEADS, from: "new leads", got: "were contacted" },
    replied: { what: "Look again at the messages your new leads get", href: "/campaigns", from: "contacted leads", got: "replied" },
    meetings: { what: "Offer a meeting to the leads who replied", href: "/inbox", from: "leads who replied", got: "booked a meeting" },
    won: { what: "Follow up with the leads who booked a meeting", href: "/pipeline", from: "leads with a meeting", got: "were won" },
};
const DROP_OFF_SHARE = 0.8;
const DROP_OFF_LEADS = 5;

function biggestDropOff({ notContacted, steps: { current, usual } }: PulseFacts): PulseAction | null {
    const losses = STEPS.slice(1).flatMap(({ key }, index) => {
        if (key === "leads") return [];
        // The leads nobody contacted already have their own action. Counting them here too would size them twice.
        if (key === "contacted" && notContacted > 0) return [];
        const before = STEPS[index]!.key;
        const [from, got, usualFrom, usualGot] = [current[before], current[key], usual[before], usual[key]];
        if (from < RATE_MINIMUM || usualFrom < RATE_MINIMUM) return [];
        // Compared without dividing, so a rate exactly at the limit does not depend on rounding.
        if (got * usualFrom * 10 >= DROP_OFF_SHARE * 10 * usualGot * from) return [];
        const missing = (usualGot * from - got * usualFrom) / usualFrom;
        if (missing < DROP_OFF_LEADS) return [];
        const meetings = key === "won" || usualGot < RATE_MINIMUM || usual.meetings === 0 ? null : (missing * usual.meetings) / usualGot;
        return [{ key, from, got, usualFrom, usualGot, missing, meetings }];
    });
    const worst = losses.sort((a, b) => (b.meetings ?? -1) - (a.meetings ?? -1))[0];
    if (!worst) return null;

    const { key, from, got, usualFrom, usualGot, missing, meetings } = worst;
    const step = DROP_OFF[key];
    const fewer = `${Math.round(missing).toLocaleString("en-US")} fewer ${step.got} than at that average`;
    let worth: PulseAction["worth"] = null;
    if (key === "won") worth = { value: missing, unit: "leads", how: fewer };
    else if (meetings !== null) {
        const then = key === "contacted" ? "leads contacted" : "leads who replied";
        const how = key === "meetings" ? fewer : `${fewer}, and ${usual.meetings.toLocaleString("en-US")} of the ${usualGot.toLocaleString("en-US")} ${then} then booked a meeting`;
        worth = { value: meetings, unit: "meetings", how };
    }
    return {
        key: "biggest_drop_off",
        what: step.what,
        why: `${got.toLocaleString("en-US")} of ${from.toLocaleString("en-US")} ${step.from} ${step.got} (${rate(got, from)}%). `
            + `In the four weeks before it was ${usualGot.toLocaleString("en-US")} of ${usualFrom.toLocaleString("en-US")} (${rate(usualGot, usualFrom)}%).`,
        worth,
        href: step.href,
    };
}

// Rule 4. Leads with no source, or one we do not know, are not a channel anyone can work on.
const NOT_A_CHANNEL = ["not_recorded", "other"];
const CHANNEL_ACTION: Record<string, { what: string; href: string }> = {
    landing_pages: { what: "Check that your landing pages are live and being shared", href: "/landing-agent" },
    imported: { what: "Import the next list of leads", href: "/leads/import" },
};

function channelFalling({ channels }: PulseFacts): PulseAction | null {
    const fallen = channels
        .map(({ key, label, current, previous }) => ({ key, label, now: current.leads, before: previous.leads }))
        .filter(({ key, now, before }) => !NOT_A_CHANNEL.includes(key) && before >= RATE_MINIMUM && now * 10 <= before * 7)
        .sort((a, b) => b.before - b.now - (a.before - a.now) || a.key.localeCompare(b.key))[0];
    if (!fallen) return null;
    const { what, href } = CHANNEL_ACTION[fallen.key] ?? { what: `Compare ${fallen.label} with your other channels`, href: "/analytics/channels" };
    return {
        key: "channel_falling",
        what,
        why: `${fallen.label}: ${plural(fallen.now, "new lead")}, down from ${fallen.before.toLocaleString("en-US")}.`,
        worth: { value: fallen.before - fallen.now, unit: "leads", how: "fewer than the week before" },
        href,
    };
}

// Rule 5.
function meetingGoalBehind({ rightNow }: PulseFacts): PulseAction | null {
    const { goal, booked, pace } = rightNow?.meetingGoal ?? {};
    if (!goal || !pace || pace.behindBy === 0) return null;
    return {
        key: "meeting_goal_behind",
        what: `Book ${plural(pace.behindBy, "more meeting", "more meetings")} to get back on pace this month`,
        why: `Right now ${plural(booked ?? 0, "meeting is", "meetings are")} booked this month, against a goal of ${goal.toLocaleString("en-US")}.`,
        worth: { value: pace.behindBy, unit: "meetings", how: "the gap to a steady pace today" },
        href: "/calendar",
    };
}

// The order here is the order of actions that are not sized in meetings.
const RULES = [repliesWaiting, channelFalling, leadsNotContacted, biggestDropOff, meetingGoalBehind];

/** Zero to three actions: sizes in meetings first, largest first, then other sizes, then what cannot be sized. */
export function actionsFor(facts: PulseFacts): PulseAction[] {
    const group = ({ worth }: PulseAction) => (worth === null ? 2 : worth.unit === "meetings" ? 0 : 1);
    return RULES.flatMap((rule) => rule(facts) ?? [])
        .sort((a, b) => group(a) - group(b)
            || (group(a) === 0 ? b.worth!.value - a.worth!.value || a.key.localeCompare(b.key) : 0))
        .slice(0, ACTIONS_AT_MOST);
}

const HEADLINE_NOUNS: Record<keyof WeekNumbers, [string, string]> = {
    leads: ["new lead", "new leads"], replies: ["lead replied", "leads replied"], meetings: ["meeting", "meetings"], won: ["deal won", "deals won"],
};

/** One fixed sentence about the week. It says what changed, with both numbers, and never why. */
export function headlineFor({ current, previous }: PulseFacts["numbers"]): string {
    const keys = ["leads", "replies", "meetings", "won"] as const;
    const moved = (key: keyof WeekNumbers) => Math.sign(current[key] - previous[key]);
    const count = (key: keyof WeekNumbers) => plural(current[key], ...HEADLINE_NOUNS[key]);
    const change = (key: keyof WeekNumbers) =>
        `${count(key)}, ${moved(key) === 0 ? "the same as before" : `${moved(key) > 0 ? "up" : "down"} from ${previous[key].toLocaleString("en-US")}`}`;

    if (keys.every((key) => current[key] === 0)) {
        const lost = keys.filter((key) => previous[key] > 0);
        if (lost.length === 0) return "Nothing was recorded in either week: no new leads, replies, meetings or wins.";
        return `Nothing new was recorded: ${lost.map(change).join(", and ")}.`;
    }

    const leads = moved("leads");
    const meetings = moved("meetings");
    if (leads !== 0 || meetings !== 0) {
        const first = leads === 0 ? "New leads stayed the same" : `${leads > 0 ? "More" : "Fewer"} leads came in`;
        const second = meetings === 0 ? "meetings stayed the same" : `${meetings > 0 ? "more" : "fewer"} meetings were booked`;
        return `${first}${leads * meetings < 0 ? ", but" : " and"} ${second}: ${change("leads")}, and ${change("meetings")}.`;
    }
    if (moved("won") !== 0) return `New leads and meetings stayed the same, and ${moved("won") > 0 ? "more" : "fewer"} deals were won: ${change("won")}.`;
    if (moved("replies") !== 0) return `New leads and meetings stayed the same, and ${moved("replies") > 0 ? "more" : "fewer"} leads replied: ${change("replies")}.`;
    return `The same as the week before: ${count("leads")}, ${count("replies")}, ${count("meetings")} and ${count("won")}.`;
}

/** The week's new leads by step. Percentages are of the step before, and null when that step has too few leads. */
export function funnelFor({ current, usual }: PulseFacts["steps"]) {
    const lost = STEPS.map(({ key }, index) => (index === 0 ? 0 : current[STEPS[index - 1]!.key] - current[key]));
    const most = current.leads >= RATE_MINIMUM ? Math.max(...lost) : 0;
    return STEPS.map(({ key, label }, index) => {
        const before = STEPS[index - 1]?.key;
        return {
            key,
            label,
            count: current[key],
            percent: before ? rate(current[key], current[before]) : null,
            usualPercent: before ? rate(usual[key], usual[before]) : null,
            losesMost: most > 0 && lost.indexOf(most) === index,
        };
    });
}

/** What the pulse could not count, only when it is true for this team. Ad spend is true for everyone for now. */
export function notSeen({ channels, rightNow, missing }: PulseFacts): string[] {
    const channel = (key: string) => channels.find((item) => item.key === key);
    const noSource = channel("not_recorded")?.current.leads ?? 0;
    const linkedIn = channel("linkedin");
    const { undatedWins, callsLogged } = missing;
    return [
        undatedWins > 0 && `${plural(undatedWins, "deal is", "deals are")} marked won with no win date, so ${undatedWins === 1 ? "it is" : "they are"} in no week.`,
        noSource > 0 && `${noSource.toLocaleString("en-US")} of the week's new leads ${noSource === 1 ? "has" : "have"} no source recorded, so we cannot say which channel brought ${noSource === 1 ? "it" : "them"}.`,
        !!linkedIn && linkedIn.current.leads + linkedIn.previous.leads > 0
            && "LinkedIn outreach and replies count only when your team marks them. Unmarked ones are missing.",
        callsLogged > 0 && `${plural(callsLogged, "phone call was", "phone calls were")} logged in the week shown. Calls do not count as contacted or replied here.`,
        !!rightNow && rightNow.whatsAppWaiting > 0
            && `Right now ${plural(rightNow.whatsAppWaiting, "WhatsApp message has", "WhatsApp messages have")} been unread for more than a day. ${rightNow.whatsAppWaiting === 1 ? "It is" : "They are"} not in the replies waiting.`,
        !!rightNow && !rightNow.meetingGoal.goal && "No monthly meeting goal is set, so the pulse cannot say whether you are on pace.",
        "Ad spend is not on this page yet. The Channels page shows cost per lead for spend you enter there.",
    ].filter((line): line is string => typeof line === "string");
}
