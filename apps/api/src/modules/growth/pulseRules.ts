// What the Growth Pulse says about a week. Pure: the numbers come in already counted (growthPulse.ts), the same numbers
// always give the same words, and nothing here is written by AI. Definitions are in docs/product/METRICS.md.
import type { MeetingPace } from "@/modules/inbox/meetingGoalService";
import type { ChannelReport } from "./channelReport";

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
