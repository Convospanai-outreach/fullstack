// The lead check: is this the right person for the audience? Fixed rules give Pass, Review or Reject with
// one reason, before any message is written. Pure: no database import. The Jev step, which can only make a
// Pass stricter, is in apps/api/src/modules/lead-check, and so is the gate that holds a first message (leadGate.ts).

import { leadFactsFrom, readIcpProfile, saidTitle, scoreIcpFit, type FitPart, type IcpProfile, type LeadFacts } from "./icpFit";
import { namesFunction, titleFit } from "./titles";

/** Raise this when the rules, the limits or the title, place and industry matching change: every lead is checked again. */
export const LEAD_CHECK_VERSION = 2;

export const LEAD_CHECK_LIMITS = {
    /** Share of the audience's criteria that must be known. */
    known: 0.6,
    /** A score under this is a Reject. */
    reject: 40,
    /** A score of this or more is a Pass. */
    pass: 70,
} as const;

export const MUST_HAVES = ["role", "geography", "industry", "employees"] as const;
export type MustHave = (typeof MUST_HAVES)[number];

export interface LeadRuleCheck {
    verdict: "PASS" | "REVIEW" | "REJECT" | "NOT_READY";
    /** Code for the rule that decided. */
    reason: string;
    /** The reason in plain words. Leads with the same label are one group. */
    label: string;
    score: number | null;
    known: number;
    specified: number;
    parts: FitPart[];
}

export type CheckableLead = { jobTitle?: string | null; location?: string | null; domain?: string | null; enrichedData?: unknown };

/** The value as it appears in a label: one spacing, so the same title typed twice is one group. */
export const quoted = (value: string) => {
    const text = value.replace(/\s+/g, " ").trim();
    return `"${text.length > 80 ? `${text.slice(0, 80)}…` : text}"`;
};

/** The label names the whole value it is about, so a decision on it can stand for later leads with the same one. */
export const namesValue = (label: string): boolean => label.endsWith('"') && !label.endsWith('…"');

/** The titles the audience wants: the buyer and whoever holds the budget are both right people. */
export const wantedTitles = (profile: IcpProfile): string[] => [...profile.roles, ...profile.budgetOwners];

/** Without a job title no lead of the audience can be checked. */
export const namesTitle = (criteria: unknown): boolean => wantedTitles(readIcpProfile(criteria)).length > 0;

/** What both apps answer when such an audience's campaign is started while the lead check holds first messages. */
export const AUDIENCE_NOT_READY = {
    error: "This audience names no job title. Add one in the ICP Builder, then start again.",
    code: "AUDIENCE_NOT_READY",
} as const;

/** A band only: with exact counts in the label every company would be a group of its own. */
const sizeBand = ({ employeesRange: band }: LeadFacts) =>
    !band ? undefined : band.min === undefined ? `up to ${band.max}` : band.max === undefined ? `${band.min}+` : `${band.min}-${band.max}`;

const NAMES: Record<Exclude<MustHave, "role">, { wrong: string; missing: string; from: string; value: (facts: LeadFacts) => string | undefined }> = {
    geography: { wrong: "Wrong place", missing: "No location", from: "location", value: (f) => f.location },
    industry: { wrong: "Wrong industry", missing: "No industry", from: "industry", value: (f) => f.industry },
    employees: { wrong: "Wrong company size", missing: "No company size", from: "company size", value: sizeBand },
};

type Settled = { state: "right" | "wrong" | "open"; reason: string; label: string };

function settleRole(wanted: string[], facts: LeadFacts): Settled {
    const said = [facts.jobTitle, facts.department, facts.seniority].filter((v): v is string => !!v);
    if (!said.length) return { state: "open", reason: "role_missing", label: "No job title" };
    const title = quoted(said[0]!);
    const fit = titleFit(wanted, saidTitle(facts));
    if (fit === "match") return { state: "right", reason: "", label: "" };
    if (fit === "other") return { state: "wrong", reason: "role_wrong", label: `Wrong title: ${title}` };
    if (fit === "close") return { state: "open", reason: "role_close", label: `Close to the title you want: ${title}` };
    if (namesFunction(saidTitle(facts))) return { state: "open", reason: "role_unknown", label: `We do not know this title: ${title}` };
    return { state: "open", reason: "role_unclear", label: `Title has no function: ${title}` };
}

function settle(must: MustHave, profile: IcpProfile, facts: LeadFacts, parts: FitPart[]): Settled | null {
    if (must === "role") return settleRole(wantedTitles(profile), facts);
    const status = parts.find((p) => p.dimension === must)?.status;
    if (!status) return null; // the audience does not name it
    const { wrong, missing, from, value } = NAMES[must];
    const said = value(facts);
    if (status === "match") return { state: "right", reason: "", label: "" };
    if (status === "miss") return { state: "wrong", reason: `${must}_wrong`, label: said ? `${wrong}: ${quoted(said)}` : wrong };
    return said ? { state: "open", reason: `${must}_unclear`, label: `Cannot tell from the ${from}: ${quoted(said)}` } : { state: "open", reason: `${must}_missing`, label: missing };
}

/** The must-haves ticked on the audience; role and place when none were ever ticked. */
export function mustHavesOf(criteria: unknown): MustHave[] {
    const ticked = criteria && typeof criteria === "object" ? (criteria as { mustHaves?: unknown }).mustHaves : undefined;
    return Array.isArray(ticked) ? MUST_HAVES.filter((m) => ticked.includes(m)) : ["role", "geography"];
}

/** The fixed rules, in order. The first one that hits decides. */
export function checkLeadRules(criteria: unknown, lead: CheckableLead): LeadRuleCheck {
    const profile = readIcpProfile(criteria);
    const facts = leadFactsFrom(lead);
    // One list of titles: scored apart, the budget owner would lose the points of the buyer and the other way round.
    // Without the website signs: they say why the company may buy now, which is for the fit score, not who this is.
    const { techMaturity: _whyNow, ...who } = profile;
    const { fit: score, known, specified, parts } = scoreIcpFit({ ...who, roles: wantedTitles(profile), budgetOwners: [], challengeSignals: [], triggerSignals: [] }, facts);
    const give = (verdict: LeadRuleCheck["verdict"], reason: string, label: string): LeadRuleCheck => ({ verdict, reason, label, score, known, specified, parts });

    if (!wantedTitles(profile).length) return give("NOT_READY", "no_role", "The audience names no job title");

    const settled = mustHavesOf(criteria).flatMap((must) => settle(must, profile, facts, parts) ?? []);
    const wrong = settled.find((s) => s.state === "wrong");
    if (wrong) return give("REJECT", wrong.reason, wrong.label);
    const open = settled.find((s) => s.state === "open");
    if (open) return give("REVIEW", open.reason, open.label);

    if (score === null || known / specified < LEAD_CHECK_LIMITS.known) return give("REVIEW", "too_little_known", "Too little known about the lead");
    if (score < LEAD_CHECK_LIMITS.reject) return give("REJECT", "score_low", `Fit score under ${LEAD_CHECK_LIMITS.reject}`);
    if (score < LEAD_CHECK_LIMITS.pass) return give("REVIEW", "score_middle", `Fit score ${LEAD_CHECK_LIMITS.reject} to ${LEAD_CHECK_LIMITS.pass - 1}`);
    return give("PASS", "fits", "Fits the audience");
}
