// What the Growth Pulse says about a week. Pure: the numbers come in already counted (growthPulse.ts), the same numbers
// always give the same words, and nothing here is written by AI. Definitions are in docs/product/METRICS.md.
import { periodText } from "@/lib/growth/pulseCopy";
import type { MeetingPace } from "@/modules/inbox/meetingGoalService";
import type { SpendLine } from "./adSpendReport";
import type { ChannelReport } from "./channelReport";
import type { ClosedBefore, Deals } from "./deals";
import type { Period } from "./period";
import type { ProductSales } from "./productReport";
import { RATE_MINIMUM, rate } from "./rate";
import type { ReplyMoodWeek } from "./replyMood";

/** Things that happened in the week, whoever the lead is. */
export type WeekNumbers = { leads: number; replies: number; meetings: number; won: number };
/** New leads, and how many got at least this far. No step is larger than the one before it. */
export type Steps = { leads: number; contacted: number; replied: number; meetings: number; won: number };

export type PulseFacts = {
    /** The week shown. */
    period: Period;
    numbers: { current: WeekNumbers; previous: WeekNumbers };
    /** `usual` is the four weeks before, added together. */
    steps: { current: Steps; usual: Steps };
    channels: ChannelReport["channels"];
    notContacted: number;
    /** Null when an older week is shown. */
    rightNow: { repliesWaiting: number; whatsAppWaiting: number; olderNotContacted: number; hasMailbox: boolean; meetingGoal: { goal: number | null; booked: number; pace: MeetingPace | null } } | null;
    missing: { undatedWins: number; callsLogged: number };
    /** `hasSpend`: the team has entered spend, for whatever dates. */
    spend: { hasSpend: boolean; lines: SpendLine[] };
    /** The four weeks that end with the week shown. */
    sales: ProductSales;
    deals: Deals;
    closedBefore: ClosedBefore | null;
    /** The week shown, then the weeks before it. */
    replyMood: ReplyMoodWeek[];
};

export type PulseAction = {
    key:
        | "leads_not_contacted" | "replies_waiting" | "biggest_drop_off" | "channel_falling" | "meeting_goal_behind"
        | "cost_rising" | "win_rate_falling" | "stalled_deals" | "one_product_carries_sales" | "reply_mood_dropping";
    what: string;
    why: string;
    /**
     * Null when there is too little to size it with. Estimates can be a fraction. `unit` is "meetings", "replies", "leads" or
     * "deals", else words that sizeText prints after the number, such as a currency code.
     */
    worth: { value: number; unit: string; how: string } | null;
    href: string;
};

const ACTIONS_AT_MOST = 3;
// By stage, not status: enriching a lead or adding it to a campaign takes it out of status NEW before anyone contacts it.
const COLD_LEADS = "/leads?pipelineState=COLD";
/** The report on the dates an action is about. Without them it opens on the last 30 days, with other numbers. */
const reportOn = (page: "channels" | "products", { from, to }: Period) =>
    `/analytics/${page}?${new URLSearchParams({ from: from.toISOString(), to: to.toISOString() })}`;
const plural = (count: number, one: string, many = `${one}s`) => `${count.toLocaleString("en-US")} ${count === 1 ? one : many}`;

const STEPS = [
    { key: "leads", label: "New leads" },
    { key: "contacted", label: "Contacted" },
    { key: "replied", label: "Replied" },
    { key: "meetings", label: "Meeting booked" },
    { key: "won", label: "Won" },
] as const satisfies ReadonlyArray<{ key: keyof Steps; label: string }>;

// Rule 1. The week's new leads, sized with the four weeks before: of the leads contacted then, how many booked a meeting.
// When none of those wait, the older ones, such as an imported list nobody started on.
function leadsNotContacted({ notContacted, rightNow, steps: { current, usual } }: PulseFacts): PulseAction | null {
    const older = rightNow?.olderNotContacted ?? 0;
    if (notContacted === 0 && older === 0) return null;
    // A team that reached someone in these weeks has a way to, with or without a mailbox.
    const needsMailbox = rightNow?.hasMailbox === false && current.contacted + usual.contacted === 0;
    const noMailbox = needsMailbox ? " No mailbox is connected, so campaign emails cannot go out." : "";
    const contact = (count: number, one: string) =>
        `${needsMailbox ? "Connect a mailbox, then contact" : "Contact"} the ${count === 1 ? one : plural(count, one)} nobody has reached yet`;
    const href = needsMailbox ? "/settings/mailboxes" : COLD_LEADS;
    if (notContacted === 0) {
        return {
            key: "leads_not_contacted",
            what: contact(older, "older lead"),
            why: `Right now ${plural(older, "cold lead")} from before the week shown ${older === 1 ? "has" : "have"} no contact recorded.${noMailbox}`,
            worth: { value: older, unit: "leads", how: "waiting for a first contact" },
            href,
        };
    }
    const canSize = usual.contacted >= RATE_MINIMUM && usual.meetings > 0;
    const olderToo = older === 0 ? "" : ` Right now ${plural(older, "older cold lead")} ${older === 1 ? "has" : "have"} none either.`;
    return {
        key: "leads_not_contacted",
        what: contact(notContacted, "new lead"),
        why: `${notContacted.toLocaleString("en-US")} of the week's ${plural(current.leads, "new lead")} still ${notContacted === 1 ? "has" : "have"} no contact recorded.${olderToo}${noMailbox}`,
        worth: canSize
            ? {
                value: (notContacted * usual.meetings) / usual.contacted,
                unit: "meetings",
                how: `${plural(notContacted, "lead")}, at the rate of the four weeks before: ${plural(usual.meetings, "meeting")} from ${usual.contacted.toLocaleString("en-US")} contacted leads`,
            }
            : null,
        href,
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

function channelFalling({ channels, period }: PulseFacts): PulseAction | null {
    const fallen = channels
        .map(({ key, label, current, previous }) => ({ key, label, now: current.leads, before: previous.leads }))
        .filter(({ key, now, before }) => !NOT_A_CHANNEL.includes(key) && before >= RATE_MINIMUM && now * 10 <= before * 7)
        .sort((a, b) => b.before - b.now - (a.before - a.now) || a.key.localeCompare(b.key))[0];
    if (!fallen) return null;
    const { what, href } = CHANNEL_ACTION[fallen.key] ?? { what: `Compare ${fallen.label} with your other channels`, href: reportOn("channels", period) };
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

// A page older than this API words only meetings, replies and leads in the singular. For any other unit it prints "undefined"
// after a size that rounds to 1 or less, so none is sent.
const FEWEST = 1.5;
const inDeals = (value: number, how: string) => ({ value, unit: value < FEWEST ? "leads" : "deals", how }); // a deal is a lead
/** `amount` is in the currency's smallest unit, and is shown as the Channels and Products pages show it. */
const inMoney = (amount: number, currency: string, how: string) => (amount / 100 < FEWEST ? null : { value: amount / 100, unit: currency, how });
const money = (amount: number, currency: string) => `${(amount / 100).toLocaleString("en-US", { maximumFractionDigits: 2 })} ${currency}`;
const partOf = (part: number, whole: number) => `${part.toLocaleString("en-US")} of ${whole.toLocaleString("en-US")}`;

const FALLEN_SHARE = 8; // of 10

/** What is missing to reach the earlier share. Null with too little in either, or when the share is not under 0.8 of the earlier one. */
function missingShare(now: { part: number; whole: number }, before: { part: number; whole: number }): number | null {
    if (now.whole < RATE_MINIMUM || before.whole < RATE_MINIMUM) return null;
    if (now.part * before.whole * 10 >= FALLEN_SHARE * before.part * now.whole) return null;
    return (before.part * now.whole - now.part * before.whole) / before.whole;
}

// Rule 6. Both 20% higher, compared without dividing. A day with no spend entered would make the other week look dearer.
function costRising({ spend, period }: PulseFacts): PulseAction | null {
    const rises = spend.lines.flatMap(({ channel, label, currency, current, previous }) => {
        const [now, before] = [current.spend ?? 0, previous.spend ?? 0];
        if (current.coveredDays < current.days || previous.coveredDays < previous.days) return [];
        if (before === 0 || current.leads === 0 || previous.leads < RATE_MINIMUM) return [];
        if (now * 10 < before * 12 || now * previous.leads * 10 < before * current.leads * 12) return [];
        return [{ channel, label, currency, now, before, current, previous, rise: (now * previous.leads) / (before * current.leads) }];
    });
    const most = rises.sort((a, b) => b.rise - a.rise || a.channel.localeCompare(b.channel) || a.currency.localeCompare(b.currency))[0];
    if (!most) return null;
    const { label, currency, now, before, current, previous } = most;
    return {
        key: "cost_rising",
        what: `Check your spend on ${label} before you add more`,
        why: `${label}: a new lead cost ${money(current.costPerLead!, currency)}, up from ${money(previous.costPerLead!, currency)}. `
            + `Spend was ${money(now, currency)}, up from ${money(before, currency)}.`,
        worth: inMoney(now - (before * current.leads) / previous.leads, currency, `above the earlier cost per lead, for the week's ${plural(current.leads, "new lead")}`),
        href: reportOn("channels", period),
    };
}

// Rule 7. Fewer wins with fewer leads is another story, so new leads must be steady or up.
function winRateFalling({ deals: { closed }, closedBefore }: PulseFacts): PulseAction | null {
    if (!closed || !closedBefore) return null;
    const { won, lost, leads } = closedBefore;
    const missing = missingShare({ part: closed.won, whole: closed.won + closed.lost }, { part: won, whole: won + lost });
    if (missing === null || leads.current * 10 < leads.previous * 9) return null;
    return {
        key: "win_rate_falling",
        what: closed.reasons.some(({ key }) => key === "NOT_GIVEN") ? "Go through the deals you lost and save why" : "Go through the reasons you lost deals",
        why: `${partOf(closed.won, closed.won + closed.lost)} closed deals were won (${rate(closed.won, closed.won + closed.lost)}%) from ${periodText(closed)}. `
            + `From ${periodText(closedBefore)} it was ${partOf(won, won + lost)} (${rate(won, won + lost)}%). `
            + `New leads were ${leads.current.toLocaleString("en-US")}, against ${leads.previous.toLocaleString("en-US")} before.`,
        worth: inDeals(missing, "fewer deals won than at the earlier win rate"),
        href: "/leads?pipelineState=CLOSED_LOST",
    };
}

// Rule 8. Deal value has no currency, and none of it is won yet.
function stalledDeals({ deals: { stalled } }: PulseFacts): PulseAction | null {
    if (!stalled || stalled.count === 0) return null;
    const { count, value, withoutValue, longest } = stalled;
    const days = plural(longest[0]!.days, "day");
    const noValue = withoutValue === 0 ? "" : `; ${withoutValue.toLocaleString("en-US")} of the ${count.toLocaleString("en-US")} ${withoutValue === 1 ? "has" : "have"} no value`;
    return {
        key: "stalled_deals",
        what: count === 1 ? "Follow up on the deal that has stalled" : `Follow up on the ${plural(count, "deal")} that have stalled`,
        why: `Right now ${plural(count, "open deal has", "open deals have")} been in the same stage for ${count === 1 ? days : "14 days or more"}, `
            + `with no message, call or meeting in the last 14 days.${count === 1 ? "" : ` The longest has been there for ${days}.`}`,
        worth: value >= FEWEST
            ? { value, unit: "in deal value", how: `not won yet${noValue}` }
            : inDeals(count, `not won yet, with ${value > 0 ? `a deal value of ${value.toLocaleString("en-US")} together` : "no deal value entered"}`),
        href: "/pipeline",
    };
}

// Rule 9. With one product in the shop it would be true every week, and there would be nothing to do about it.
const SALES_ORDERS = 10;
const NAME_LENGTH = 60;

/** A name a person typed, on one line and short enough to read in a sentence. */
function shortName(name: string): string {
    const letters = [...name.replace(/\s+/g, " ").trim()];
    return letters.length > NAME_LENGTH ? `${letters.slice(0, NAME_LENGTH - 1).join("")}…` : letters.join("");
}

function oneProductCarriesSales({ sales }: PulseFacts): PulseAction | null {
    if (sales.products < 2) return null;
    // Currencies come with the most paid orders first, and their products with the most revenue first.
    const [found] = sales.currencies.flatMap(({ currency, revenue: { current: total }, paidOrders: { current: orders }, top: [best] }) =>
        (best && orders >= SALES_ORDERS && best.revenue.current * 10 > total * 7 ? [{ currency, total, orders, part: best.revenue.current, name: shortName(best.name) }] : []));
    if (!found) return null;
    const { currency, total, orders, part, name } = found;
    const share = rate(part, total);
    return {
        key: "one_product_carries_sales",
        what: `Promote another product next to "${name}"`,
        why: `From ${periodText(sales.period)}, "${name}" brought in ${money(part, currency)} of the ${money(total, currency)} net revenue`
            + `${share === null ? "" : ` (${share}%)`}. There were ${orders.toLocaleString("en-US")} paid orders in ${currency}.`,
        worth: inMoney(part, currency, "net revenue from that product in those four weeks"),
        href: reportOn("products", sales.period),
    };
}

// Rule 10. Whole weeks only: the page does not compare this week so far.
function replyMoodDropping({ replyMood: [now, before] }: PulseFacts): PulseAction | null {
    if (!now || !before || now.soFar) return null;
    const missing = missingShare({ part: now.counts.interested, whole: now.total }, { part: before.counts.interested, whole: before.total });
    if (missing === null) return null;
    return {
        key: "reply_mood_dropping",
        what: "Read the week's replies before you send more messages",
        // Where the replies came from, because "Leads who replied" beside it counts leads and has more channels.
        why: `${partOf(now.counts.interested, now.total)} replies on email, Instagram and Facebook were interested (${rate(now.counts.interested, now.total)}%). `
            + `The week before it was ${partOf(before.counts.interested, before.total)} (${rate(before.counts.interested, before.total)}%).`,
        worth: { value: missing, unit: "replies", how: "fewer interested replies than at the earlier share" },
        href: "/inbox",
    };
}

type Rule = (facts: PulseFacts) => PulseAction | null;
// Inside a group, the order here is the order shown. Only meetings to book are sorted by size first.
const PEOPLE_WAITING: Rule[] = [repliesWaiting, stalledDeals];
const MEETINGS_TO_BOOK: Rule[] = [leadsNotContacted, biggestDropOff, meetingGoalBehind];
const WARNING_SIGNS: Rule[] = [winRateFalling, costRising, replyMoodDropping, channelFalling, oneProductCarriesSales];

/** Sizes in meetings first, largest first and then by key. The others keep their order. */
function byMeetings(a: PulseAction, b: PulseAction): number {
    const size = ({ worth }: PulseAction) => (worth?.unit === "meetings" ? worth.value : null);
    const [sizeA, sizeB] = [size(a), size(b)];
    if (sizeA === null || sizeB === null) return Number(sizeA === null) - Number(sizeB === null);
    return sizeB - sizeA || a.key.localeCompare(b.key);
}

/**
 * Zero to three actions: the first of each group, then the next of the first group, the second and the third while there is
 * room. Shown group by group. Money and meetings are never compared.
 */
export function actionsFor(facts: PulseFacts): PulseAction[] {
    const fired = (rules: Rule[]) => rules.flatMap((rule) => rule(facts) ?? []);
    const groups = [fired(PEOPLE_WAITING), fired(MEETINGS_TO_BOOK).sort(byMeetings), fired(WARNING_SIGNS)];
    const chosen = [...groups.flatMap((group) => group.slice(0, 1)), ...groups.flatMap((group) => group.slice(1))].slice(0, ACTIONS_AT_MOST);
    return groups.flat().filter((action) => chosen.includes(action));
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

/** What the pulse could not count, only when it is true for this team. */
export function notSeen({ channels, rightNow, missing, spend }: PulseFacts): string[] {
    const channel = (key: string) => channels.find((item) => item.key === key);
    const noSource = channel("not_recorded")?.current.leads ?? 0;
    const linkedIn = channel("linkedin");
    const { undatedWins, callsLogged } = missing;
    const noSpend = spend.lines.every(({ current }) => current.spend === null);
    const adsLeads = channel("meta_ads")?.current.leads ?? 0;
    // With a line for the ads, spend missing from this week is one of the gaps.
    const noAdsLine = adsLeads > 0 && !spend.lines.some((line) => line.channel === "meta_ads");
    const spendGaps = spend.lines.filter(({ current, previous }) => current.coveredDays < current.days || previous.coveredDays < previous.days);
    return [
        undatedWins > 0 && `${plural(undatedWins, "deal is", "deals are")} marked won with no win date, so ${undatedWins === 1 ? "it is" : "they are"} in no week.`,
        noSource > 0 && `${noSource.toLocaleString("en-US")} of the week's new leads ${noSource === 1 ? "has" : "have"} no source recorded, so we cannot say which channel brought ${noSource === 1 ? "it" : "them"}.`,
        !!linkedIn && linkedIn.current.leads + linkedIn.previous.leads > 0
            && "LinkedIn outreach and replies count only when your team marks them. Unmarked ones are missing.",
        callsLogged > 0 && `${plural(callsLogged, "phone call was", "phone calls were")} logged in the week shown. Calls do not count as contacted or replied here.`,
        !!rightNow && rightNow.whatsAppWaiting > 0
            && `Right now ${plural(rightNow.whatsAppWaiting, "WhatsApp message has", "WhatsApp messages have")} been unread for more than a day. ${rightNow.whatsAppWaiting === 1 ? "It is" : "They are"} not in the replies waiting.`,
        !!rightNow && !rightNow.meetingGoal.goal && "No monthly meeting goal is set, so the pulse cannot say whether you are on pace.",
        noSpend && (spend.hasSpend || adsLeads > 0)
            && "No ad spend is entered for the week shown, so we cannot say what its leads cost. You can add it on the Channels page.",
        !noSpend && noAdsLine
            && "No ad spend is entered for Facebook and Instagram ads in the week shown, so we cannot say what its leads cost. You can add it on the Channels page.",
        !noSpend && spendGaps.length > 0
            && `Ad spend for ${spendGaps.map(({ label, currency }) => `${label} (${currency})`).join(", ")} is entered for only some days of the two weeks, so its cost per lead is not compared.`,
    ].filter((line): line is string => typeof line === "string");
}
