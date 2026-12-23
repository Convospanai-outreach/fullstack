// ICP fit: who the company is (industry, size, revenue, place, the person's role) and why it would
// buy (a business challenge, a buying trigger, tech maturity, reaching the budget owner).
// Shared by apps/api and apps/web so both score a lead the same way. Pure: no database import.
//
// ICPs are saved in several shapes: the ICP builder page stores { industry, role, size, geographies },
// the agent tools store { industries, buyerTitles, companySizes }, the older matcher shape is
// { industries, jobTitles, companySize: {min,max} }, and the playbook and landing pages store only
// { description }. readIcpProfile reads all of them.
//
// A lead is scored only on what the ICP asks for. When the ICP asks for something the lead has no
// data on, that part is unknown: it counts neither for nor against the lead, and coverage says how
// much of the ICP could be checked. Titles are read by titles.ts and places by places.ts.

import { placeFit } from "./places";
import { hasPhrase, namesFunction, titleFit, titleList } from "./titles";

/** NetJana's website signals (src/signals/website/catalog.ts in NetJana). Read from the company's own pages. */
export const SIGNAL_KEYS = [
    "no_online_booking",
    "running_ads",
    "no_structured_data",
    "blog_stale",
    "blocks_ai_crawlers",
    "tech_stack",
    "hiring_open_roles",
    "has_contact_form",
    "self_stated_funding",
] as const;
export type SignalKey = (typeof SIGNAL_KEYS)[number];

export const SIGNAL_LABELS: Record<SignalKey, string> = {
    no_online_booking: "No online booking",
    running_ads: "Running ads",
    no_structured_data: "No structured data",
    blog_stale: "Blog not updated in 12 months",
    blocks_ai_crawlers: "Blocks AI crawlers",
    tech_stack: "Tech stack",
    hiring_open_roles: "Hiring for your target roles",
    has_contact_form: "Has a contact form",
    self_stated_funding: "Says it raised funding or joined an accelerator",
};

/** Ticked by default in the ICP builder; the team can change them per ICP. */
export const DEFAULT_CHALLENGE_SIGNALS: SignalKey[] = ["no_online_booking", "no_structured_data", "blog_stale"];
export const DEFAULT_TRIGGER_SIGNALS: SignalKey[] = ["hiring_open_roles", "self_stated_funding", "running_ads"];

export const DECISION_PROCESSES = ["single", "champion_approver", "committee"] as const;
export type DecisionProcess = (typeof DECISION_PROCESSES)[number];
export const DECISION_PROCESS_LABELS: Record<DecisionProcess, string> = {
    single: "One person decides",
    champion_approver: "A champion, then someone approves",
    committee: "A buying committee",
};

export type Range = { min?: number; max?: number };

export interface IcpProfile {
    industries: string[];
    roles: string[];
    geographies: string[];
    employees?: Range;
    /** The employee bands picked, when there were several; a company in any of them matches. */
    employeeBands?: Range[];
    /** Annual revenue, USD. */
    revenue?: Range;
    /** The problem the team solves, in its own words. Used for writing, not scoring. */
    challenge?: string;
    /** Website signals that show the company has that problem. */
    challengeSignals: SignalKey[];
    /** Website signals that show the company may buy now. */
    triggerSignals: SignalKey[];
    /** Number of website and marketing tools NetJana detects (the tech_stack signal). */
    techMaturity?: Range;
    /** Titles that hold the budget, as opposed to the people who use the product. */
    budgetOwners: string[];
    decisionProcess?: DecisionProcess;
    /** Typical first-year deal value, USD. */
    dealValue?: number;
}

const clip = (text: string, max: number) => (text.length > max ? `${text.slice(0, max)}…` : text);

/** A list of strings, or one string that may hold a comma/semicolon separated list. */
export function textList(value: unknown, max: number): string[] {
    const raw = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[,;]/) : [];
    return raw
        .filter((v): v is string => typeof v === "string" && v.trim() !== "")
        .slice(0, max)
        .map((v) => clip(v.trim(), 60));
}

const firstList = (c: Record<string, unknown>, keys: string[], max: number): string[] => {
    for (const k of keys) {
        const v = textList(c[k], max);
        if (v.length) return v;
    }
    return [];
};

const firstTitles = (c: Record<string, unknown>, keys: string[]): string[] => keys.map((k) => titleList(c[k])).find((v) => v.length) ?? [];

const num = (value: unknown): number | undefined => {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    // "$" or "," alone is not zero.
    const digits = typeof value === "string" ? value.replace(/[,\s$]/g, "") : "";
    if (digits !== "") {
        const n = Number(digits);
        if (Number.isFinite(n)) return n;
    }
    return undefined;
};

function readRange(value: unknown): Range | undefined {
    if (!value || typeof value !== "object" || Array.isArray(value)) return undefined;
    const { min, max } = value as { min?: unknown; max?: unknown };
    const range: Range = {};
    const lo = num(min);
    const hi = num(max);
    if (lo !== undefined) range.min = lo;
    if (hi !== undefined) range.max = hi;
    // A range that ends below where it starts can match nothing; it is treated as not given.
    if (range.min !== undefined && range.max !== undefined && range.min > range.max) return undefined;
    return range.min !== undefined || range.max !== undefined ? range : undefined;
}

const ONE_GROUPED_BAND = /^\s*\d{1,3}(,\d{3})+(\s*(-|–|to)\s*\d{1,3}(,\d{3})*|\s*\+)[a-z\s]*$|^\s*\d{1,3}\s*(-|–|to)\s*\d{1,3}(,\d{3})+[a-z\s]*$/i;

const SIZE_WORDS: [RegExp, Range][] = [
    [/\bstart-?ups?\b/i, { min: 1, max: 50 }],
    [/\b(smbs?|smes?)\b/i, { min: 1, max: 999 }],
    [/\bsmall\b/i, { min: 1, max: 99 }],
    [/\b(mid(dle|market|sized?)?|medium)\b/i, { min: 100, max: 999 }],
    [/\b(enterprises?|large)\b/i, { min: 1000 }],
];

/**
 * "50-200", "11-50 employees", "1000+", "1,000 - 5,000", or a word such as "Enterprise" when there is no
 * number. Several bands make one range from the lowest to the highest.
 */
export function parseSizeBands(bands: string[]): Range | undefined {
    let min: number | undefined;
    let max: number | undefined;
    let open = false;
    let any = false;
    const add = (lo: number, hi?: number) => {
        min = min === undefined ? lo : Math.min(min, lo);
        if (hi === undefined) open = true;
        else max = max === undefined ? hi : Math.max(max, hi);
        any = true;
    };
    for (const band of bands) {
        const text = band.replace(/,/g, "");
        const between = text.match(/(\d+)\s*(?:-|–|to)\s*(\d+)/);
        const plus = text.match(/(\d+)\s*\+/);
        if (between) add(Number(between[1]), Number(between[2]));
        else if (plus) add(Number(plus[1]));
        else for (const [word, range] of SIZE_WORDS) if (word.test(text)) add(range.min!, range.max);
    }
    if (!any) return undefined;
    return { ...(min !== undefined ? { min } : {}), ...(!open && max !== undefined ? { max } : {}) };
}

const signalList = (value: unknown): SignalKey[] =>
    Array.isArray(value) ? [...new Set(value.filter((v): v is SignalKey => (SIGNAL_KEYS as readonly unknown[]).includes(v)))] : [];

export function readIcpProfile(criteria: unknown): IcpProfile {
    const c = (criteria && typeof criteria === "object" && !Array.isArray(criteria) ? criteria : {}) as Record<string, unknown>;
    // "companySize" is a {min,max} range from the matcher or a "50-500" band from sample workspaces.
    // One range such as "1,000 - 5,000" is read whole, so its commas are not taken for a list.
    const sizeKey = ["size", "companySizes", "companySize"].find((k) => textList(c[k], 5).length);
    const said = sizeKey ? c[sizeKey] : undefined;
    const bands = typeof said === "string" && ONE_GROUPED_BAND.test(said) ? [said] : textList(said, 5);
    const employees = readRange(c["employees"]) ?? readRange(c["companySize"]) ?? parseSizeBands(bands);
    const employeeBands = readRange(c["employees"]) ?? readRange(c["companySize"]) ? [] : bands.map((b) => parseSizeBands([b])).filter((r): r is Range => !!r);
    const revenue = readRange(c["revenue"]);
    const techMaturity = readRange(c["techMaturity"]);
    const challenge = typeof c["challenge"] === "string" && c["challenge"].trim() ? clip(c["challenge"].trim(), 500)
        : typeof c["painPoints"] === "string" && c["painPoints"].trim() ? clip(c["painPoints"].trim(), 500) : undefined;
    const decision = c["decisionProcess"];
    const dealValue = num(c["dealValue"]);
    return {
        industries: firstList(c, ["industries", "industry"], 5),
        roles: firstTitles(c, ["buyerTitles", "jobTitles", "role", "titles"]),
        geographies: firstList(c, ["geographies", "geography", "regions"], 6),
        ...(employees ? { employees } : {}),
        ...(employeeBands.length > 1 ? { employeeBands } : {}),
        ...(revenue ? { revenue } : {}),
        ...(challenge ? { challenge } : {}),
        challengeSignals: signalList(c["challengeSignals"]),
        triggerSignals: signalList(c["triggerSignals"]),
        ...(techMaturity ? { techMaturity } : {}),
        budgetOwners: titleList(c["budgetOwners"]),
        ...((DECISION_PROCESSES as readonly unknown[]).includes(decision) ? { decisionProcess: decision as DecisionProcess } : {}),
        ...(dealValue !== undefined && dealValue > 0 ? { dealValue } : {}),
    };
}

// --- The lead side ---------------------------------------------------------------------------

/** What NetJana last read from the lead's company website, kept on Lead.enrichedData.websiteSignals. */
export interface StoredWebsiteSignals {
    domain: string;
    checkedAt: string;
    values: Partial<Record<SignalKey, { present: boolean; number?: number; evidenceUrl?: string | null }>>;
    /** When NetJana last saw these on the site (checkedAt is when they were stored here). */
    observedAt?: string;
    /** Set when NetJana tried the site and could not read it; every website part stays unknown. */
    unreadable?: string;
    /** The latest re-check could not read the site; the values are from an earlier one. */
    failedAt?: string;
    /** Job titles the "hiring for your target roles" sign was looked up for. */
    targetRoles?: string[];
}

export interface LeadFacts {
    industry?: string;
    jobTitle?: string;
    seniority?: string;
    department?: string;
    location?: string;
    employees?: number;
    /** When only a band is known ("11-50"). */
    employeesRange?: Range;
    revenue?: number;
    signals?: StoredWebsiteSignals["values"];
    signalRoles?: string[];
}

const str = (value: unknown): string | undefined => (typeof value === "string" && value.trim() ? value.trim() : undefined);
const obj = (value: unknown): Record<string, unknown> =>
    value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/**
 * Website signals stored on the lead, unless they were read from another domain than the lead's
 * current one (the company changed after the check).
 */
export function currentWebsiteSignals(lead: { domain?: string | null; enrichedData?: unknown }): StoredWebsiteSignals | undefined {
    const stored = obj(obj(lead.enrichedData)["websiteSignals"]);
    if (!stored["values"] || typeof stored["values"] !== "object") return undefined;
    const from = str(stored["domain"])?.toLowerCase();
    const now = str(lead.domain ?? undefined)?.toLowerCase();
    if (from && from !== now) return undefined;
    return stored as unknown as StoredWebsiteSignals;
}

/** The facts a lead row carries, wherever enrichment put them. */
export function leadFactsFrom(lead: { jobTitle?: string | null; location?: string | null; domain?: string | null; enrichedData?: unknown }): LeadFacts {
    const e = obj(lead.enrichedData);
    const netjanaData = obj(e["netjanaData"]); // contacts pulled from NetJana's data layer
    const netjana = obj(e["netjana"]); // NetJana intel signals
    const website = currentWebsiteSignals(lead);
    const signals = website?.values;
    const facts: LeadFacts = {};
    const industry = str(e["industry"]) ?? str(netjanaData["industry"]) ?? str(netjana["industry"]);
    const jobTitle = str(lead.jobTitle);
    const seniority = str(netjanaData["seniority"]);
    const department = str(netjanaData["department"]);
    const location = str(lead.location);
    // Columns from a NetJana file keep their own headings ("Company Size"), under netjanaData.details.
    const columns = Object.fromEntries(
        Object.entries(obj(netjanaData["details"])).map(([k, v]) => [k.trim().toLowerCase().replace(/[\s-]+/g, "_"), v]),
    );
    const sizeKeys = ["company_size", "employee_count", "employees"];
    // Of one source an exact count says more than a band; a band of the first source still beats an older column.
    const [size] = [e, columns].flatMap((from): Pick<LeadFacts, "employees" | "employeesRange">[] => {
        const employees = sizeKeys.map((k) => num(from[k])).find((n) => n !== undefined);
        if (employees !== undefined) return [{ employees }];
        const employeesRange = sizeKeys.map((k) => str(from[k])).map((v) => v && parseSizeBands([v])).find((r) => !!r);
        return employeesRange ? [{ employeesRange }] : [];
    });
    const revenue = [e, columns].flatMap((from) => [num(from["annual_revenue"]), num(from["revenue"])]).find((n) => n !== undefined);
    if (industry) facts.industry = industry;
    if (jobTitle) facts.jobTitle = jobTitle;
    if (seniority) facts.seniority = seniority;
    if (department) facts.department = department;
    if (location) facts.location = location;
    if (size) Object.assign(facts, size);
    if (revenue !== undefined) facts.revenue = revenue;
    if (signals && typeof signals === "object") facts.signals = signals as StoredWebsiteSignals["values"];
    const roles: unknown = website?.targetRoles;
    if (Array.isArray(roles) && roles.every((r) => typeof r === "string")) facts.signalRoles = roles;
    else if (roles !== undefined && facts.signals) {
        // Unreadable roles: we cannot tell whose hiring this is.
        const { hiring_open_roles: _unknownRoles, ...rest } = facts.signals;
        facts.signals = rest;
    }
    return facts;
}

// --- Scoring ---------------------------------------------------------------------------------

export const FIT_DIMENSIONS = {
    industry: { label: "Industry", weight: 15 },
    employees: { label: "Company size", weight: 10 },
    revenue: { label: "Revenue", weight: 10 },
    geography: { label: "Geography", weight: 10 },
    role: { label: "Role", weight: 15 },
    budgetOwner: { label: "Budget owner", weight: 10 },
    challenge: { label: "Business challenge", weight: 15 },
    trigger: { label: "Buying trigger", weight: 10 },
    techMaturity: { label: "Tech maturity", weight: 5 },
} as const;
export type FitDimension = keyof typeof FIT_DIMENSIONS;
export type FitStatus = "match" | "miss" | "unknown";

export interface FitPart {
    dimension: FitDimension;
    status: FitStatus;
}

export interface IcpFit {
    /** 0-100 over the parts that could be checked; null when nothing could be. */
    fit: number | null;
    /** Parts the ICP asks for, and how many of those the lead has data on. */
    specified: number;
    known: number;
    parts: FitPart[];
}

const norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ").trim();
const overlaps = (a: string, b: string) => hasPhrase(a, b) || hasPhrase(b, a);

const inRange = (value: number, range: Range) =>
    (range.min === undefined || value >= range.min) && (range.max === undefined || value <= range.max);

/** A headcount, or a band of it, against the bands asked for. A band only partly inside is unknown. */
function sizeStatus(bands: Range[], facts: LeadFacts): FitStatus {
    if (facts.employees !== undefined) return bands.some((b) => inRange(facts.employees!, b)) ? "match" : "miss";
    if (!facts.employeesRange) return "unknown";
    const ends = (r: Range) => [r.min ?? 0, r.max ?? Infinity] as const;
    const [lo, hi] = ends(facts.employeesRange);
    if (bands.map(ends).some(([min, max]) => lo >= min && hi <= max)) return "match";
    return bands.map(ends).some(([min, max]) => lo <= max && hi >= min) ? "unknown" : "miss";
}

/** The person's title as titles.ts reads it. */
export const saidTitle = (facts: LeadFacts): { title?: string; seniority?: string; department?: string } => ({
    ...(facts.jobTitle ? { title: facts.jobTitle } : {}),
    ...(facts.seniority ? { seniority: facts.seniority } : {}),
    ...(facts.department ? { department: facts.department } : {}),
});

function titleStatus(titles: string[], facts: LeadFacts): FitStatus {
    const said = saidTitle(facts);
    const fit = titleFit(titles, said);
    // "Sr. Manager" does not say of what; words we do not know ("Dietician") do say it is something else.
    if (fit === "unclear") return namesFunction(said) ? "miss" : "unknown";
    return fit === "match" ? "match" : "miss";
}

/** Any chosen signal present: match. Every chosen signal checked and absent: miss. Otherwise unknown. */
function signalStatus(keys: SignalKey[], signals: LeadFacts["signals"]): FitStatus {
    if (!signals) return "unknown";
    let allChecked = true;
    for (const key of keys) {
        const seen = signals[key];
        if (!seen) allChecked = false;
        else if (seen.present) return "match";
    }
    return allChecked ? "miss" : "unknown";
}

/** The titles NetJana is asked to look for in job openings (it takes 10 at most). */
export const targetRolesOf = (profile: IcpProfile): string[] => [...new Set([...profile.roles, ...profile.budgetOwners])].slice(0, 10);

const sameRoles = (a: string[], b: string[]) => a.map(norm).sort().join("|") === b.map(norm).sort().join("|");

/** The lead's website signals, without a hiring sign that was looked up for another profile's roles. */
function signalsFor(profile: IcpProfile, facts: LeadFacts): LeadFacts["signals"] {
    if (!facts.signals || !facts.signalRoles || sameRoles(facts.signalRoles, targetRolesOf(profile))) return facts.signals;
    const { hiring_open_roles: _otherRoles, ...rest } = facts.signals;
    return rest;
}

export function scoreIcpFit(profile: IcpProfile, facts: LeadFacts): IcpFit {
    const signals = signalsFor(profile, facts);
    const parts: FitPart[] = [];
    const add = (dimension: FitDimension, status: FitStatus) => parts.push({ dimension, status });

    if (profile.industries.length) {
        add("industry", !facts.industry ? "unknown" : profile.industries.some((i) => overlaps(i, facts.industry!)) ? "match" : "miss");
    }
    if (profile.employees) {
        const bands = profile.employeeBands ?? [profile.employees];
        add("employees", sizeStatus(bands, facts));
    }
    if (profile.revenue) {
        add("revenue", facts.revenue === undefined ? "unknown" : inRange(facts.revenue, profile.revenue) ? "match" : "miss");
    }
    if (profile.geographies.length) {
        add("geography", placeFit(profile.geographies, facts.location ?? ""));
    }
    if (profile.roles.length) add("role", titleStatus(profile.roles, facts));
    if (profile.budgetOwners.length) add("budgetOwner", titleStatus(profile.budgetOwners, facts));
    if (profile.challengeSignals.length) add("challenge", signalStatus(profile.challengeSignals, signals));
    if (profile.triggerSignals.length) add("trigger", signalStatus(profile.triggerSignals, signals));
    if (profile.techMaturity) {
        const tools = facts.signals?.tech_stack?.number;
        add("techMaturity", tools === undefined ? "unknown" : inRange(tools, profile.techMaturity) ? "match" : "miss");
    }

    let knownWeight = 0;
    let matchedWeight = 0;
    for (const part of parts) {
        if (part.status === "unknown") continue;
        knownWeight += FIT_DIMENSIONS[part.dimension].weight;
        if (part.status === "match") matchedWeight += FIT_DIMENSIONS[part.dimension].weight;
    }
    const known = parts.filter((p) => p.status !== "unknown").length;
    return {
        fit: knownWeight > 0 ? Math.round((100 * matchedWeight) / knownWeight) : null,
        specified: parts.length,
        known,
        parts,
    };
}

/** Score a lead row against saved ICP criteria. */
export function scoreLeadAgainstCriteria(
    criteria: unknown,
    lead: { jobTitle?: string | null; location?: string | null; domain?: string | null; enrichedData?: unknown },
): IcpFit {
    return scoreIcpFit(readIcpProfile(criteria), leadFactsFrom(lead));
}

/** Kept on Lead.enrichedData.icpFit so lists and the lead page can show why a lead scored as it did. */
export interface StoredIcpFit extends IcpFit {
    icpId: string;
    scoredAt: string;
}

/**
 * The Lead fields to write after scoring: icpFitScore (null when nothing could be checked) and the
 * breakdown under enrichedData.icpFit, every other enrichedData key kept.
 */
export function icpFitWrite(
    icpId: string,
    criteria: unknown,
    lead: { jobTitle?: string | null; location?: string | null; domain?: string | null; enrichedData?: unknown },
    now: Date = new Date(),
): { icpFitScore: number | null; enrichedData: Record<string, unknown> } {
    const { icpFitScore, icpFit } = icpFitRecord(icpId, criteria, lead, now);
    return { icpFitScore, enrichedData: { ...obj(lead.enrichedData), icpFit } };
}

/** The score and the breakdown to keep under enrichedData.icpFit; apps write that one key in the database. */
export function icpFitRecord(
    icpId: string,
    criteria: unknown,
    lead: { jobTitle?: string | null; location?: string | null; domain?: string | null; enrichedData?: unknown },
    now: Date = new Date(),
): { icpFitScore: number | null; icpFit: StoredIcpFit } {
    const result = scoreLeadAgainstCriteria(criteria, lead);
    return { icpFitScore: result.fit, icpFit: { ...result, icpId, scoredAt: now.toISOString() } };
}

export function storedIcpFit(enrichedData: unknown): StoredIcpFit | null {
    const f = obj(enrichedData)["icpFit"];
    return f && typeof f === "object" && Array.isArray((f as StoredIcpFit).parts) ? (f as StoredIcpFit) : null;
}

/** Where this person sits in the deal, when the ICP says who holds the budget or who the buyer is. */
export type DealRole = "budget_owner" | "buyer" | "other";
export function dealRole(profile: IcpProfile, facts: LeadFacts): DealRole | null {
    if (!profile.budgetOwners.length && !profile.roles.length) return null;
    if (!facts.jobTitle && !facts.seniority) return null;
    if (profile.budgetOwners.length && titleStatus(profile.budgetOwners, facts) === "match") return "budget_owner";
    if (profile.roles.length && titleStatus(profile.roles, facts) === "match") return "buyer";
    return "other";
}

/**
 * Who to work first: fit, raised by intent (0-1, from engagement and NetJana buying signals).
 * A fit checked on few of the ICP's parts is pulled toward neutral (50), so a lead matching the one
 * part we know doesn't outrank one checked on most parts. A good fit with no intent yet keeps half
 * its weight; a poor fit stays low however active it is.
 */
export function priorityScore(
    fit: number | null,
    intent: number | null | undefined,
    coverage?: { known: number; specified: number } | null,
): number | null {
    if (fit === null) return null;
    const share = coverage && coverage.specified > 0 ? Math.min(1, coverage.known / coverage.specified) : 1;
    const settled = 50 + (fit - 50) * share;
    const i = Math.min(1, Math.max(0, intent ?? 0));
    return Math.round(settled * (0.5 + 0.5 * i));
}

/** The ICP's typical deal value weighted by how well this lead fits it. */
export function valuePotential(profile: IcpProfile, fit: number | null): number | null {
    if (profile.dealValue === undefined || fit === null) return null;
    return Math.round((profile.dealValue * fit) / 100);
}

/** What the lead page shows about fit: the breakdown, the person's deal role, value and priority. */
export interface LeadFitView extends IcpFit {
    icpName: string | null;
    dealRole: DealRole | null;
    valuePotential: number | null;
    priority: number | null;
    challenge: string | null;
    decisionProcess: DecisionProcess | null;
    websiteSignalsCheckedAt: string | null;
}

export function leadFitView(
    icp: { name?: string | null; criteria: unknown } | null | undefined,
    lead: { jobTitle?: string | null; location?: string | null; domain?: string | null; enrichedData?: unknown; intentScore?: number | null },
): LeadFitView | null {
    if (!icp) return null;
    const profile = readIcpProfile(icp.criteria);
    const facts = leadFactsFrom(lead);
    const result = scoreIcpFit(profile, facts);
    const checkedAt = currentWebsiteSignals(lead)?.checkedAt;
    return {
        ...result,
        icpName: icp.name ?? null,
        dealRole: dealRole(profile, facts),
        valuePotential: valuePotential(profile, result.fit),
        priority: priorityScore(result.fit, lead.intentScore, result),
        challenge: profile.challenge ?? null,
        decisionProcess: profile.decisionProcess ?? null,
        websiteSignalsCheckedAt: typeof checkedAt === "string" && checkedAt ? checkedAt : null,
    };
}
