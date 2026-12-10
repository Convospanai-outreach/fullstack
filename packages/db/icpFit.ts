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
// much of the ICP could be checked.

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

const num = (value: unknown): number | undefined => {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim() !== "") {
        const n = Number(value.replace(/[,\s$]/g, ""));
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
    return range.min !== undefined || range.max !== undefined ? range : undefined;
}

/** "50-200", "11-50 employees", "1000+", "1,000 - 5,000". Several bands make one range from the lowest to the highest. */
export function parseSizeBands(bands: string[]): Range | undefined {
    let min: number | undefined;
    let max: number | undefined;
    let open = false;
    let any = false;
    for (const band of bands) {
        const text = band.replace(/,/g, "");
        const between = text.match(/(\d+)\s*(?:-|–|to)\s*(\d+)/);
        const plus = text.match(/(\d+)\s*\+/);
        if (between) {
            const lo = Number(between[1]);
            const hi = Number(between[2]);
            min = min === undefined ? lo : Math.min(min, lo);
            max = max === undefined ? hi : Math.max(max, hi);
            any = true;
        } else if (plus) {
            const lo = Number(plus[1]);
            min = min === undefined ? lo : Math.min(min, lo);
            open = true;
            any = true;
        }
    }
    if (!any) return undefined;
    return { ...(min !== undefined ? { min } : {}), ...(!open && max !== undefined ? { max } : {}) };
}

const signalList = (value: unknown): SignalKey[] =>
    Array.isArray(value) ? [...new Set(value.filter((v): v is SignalKey => (SIGNAL_KEYS as readonly unknown[]).includes(v)))] : [];

export function readIcpProfile(criteria: unknown): IcpProfile {
    const c = (criteria && typeof criteria === "object" && !Array.isArray(criteria) ? criteria : {}) as Record<string, unknown>;
    const employees = readRange(c["employees"]) ?? readRange(c["companySize"]) ?? parseSizeBands(firstList(c, ["size", "companySizes"], 5));
    const revenue = readRange(c["revenue"]);
    const techMaturity = readRange(c["techMaturity"]);
    const challenge = typeof c["challenge"] === "string" && c["challenge"].trim() ? clip(c["challenge"].trim(), 500)
        : typeof c["painPoints"] === "string" && c["painPoints"].trim() ? clip(c["painPoints"].trim(), 500) : undefined;
    const decision = c["decisionProcess"];
    const dealValue = num(c["dealValue"]);
    return {
        industries: firstList(c, ["industries", "industry"], 5),
        roles: firstList(c, ["buyerTitles", "jobTitles", "role"], 6),
        geographies: firstList(c, ["geographies", "geography"], 6),
        ...(employees ? { employees } : {}),
        ...(revenue ? { revenue } : {}),
        ...(challenge ? { challenge } : {}),
        challengeSignals: signalList(c["challengeSignals"]),
        triggerSignals: signalList(c["triggerSignals"]),
        ...(techMaturity ? { techMaturity } : {}),
        budgetOwners: firstList(c, ["budgetOwners"], 6),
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
    /** Set when NetJana tried the site and could not read it; every website part stays unknown. */
    unreadable?: string;
}

export interface LeadFacts {
    industry?: string;
    jobTitle?: string;
    seniority?: string;
    location?: string;
    employees?: number;
    revenue?: number;
    signals?: StoredWebsiteSignals["values"];
}

const str = (value: unknown): string | undefined => (typeof value === "string" && value.trim() ? value.trim() : undefined);
const obj = (value: unknown): Record<string, unknown> =>
    value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : {};

/** The facts a lead row carries, wherever enrichment put them. */
export function leadFactsFrom(lead: { jobTitle?: string | null; location?: string | null; enrichedData?: unknown }): LeadFacts {
    const e = obj(lead.enrichedData);
    const netjanaData = obj(e["netjanaData"]); // contacts pulled from NetJana's data layer
    const netjana = obj(e["netjana"]); // NetJana intel signals
    const signals = obj(e["websiteSignals"])["values"];
    const facts: LeadFacts = {};
    const industry = str(e["industry"]) ?? str(netjanaData["industry"]) ?? str(netjana["industry"]);
    const jobTitle = str(lead.jobTitle);
    const seniority = str(netjanaData["seniority"]);
    const location = str(lead.location);
    const employees = num(e["company_size"]) ?? num(e["employee_count"]) ?? num(e["employees"]);
    const revenue = num(e["annual_revenue"]) ?? num(e["revenue"]);
    if (industry) facts.industry = industry;
    if (jobTitle) facts.jobTitle = jobTitle;
    if (seniority) facts.seniority = seniority;
    if (location) facts.location = location;
    if (employees !== undefined) facts.employees = employees;
    if (revenue !== undefined) facts.revenue = revenue;
    if (signals && typeof signals === "object") facts.signals = signals as StoredWebsiteSignals["values"];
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
const overlaps = (a: string, b: string) => {
    const x = norm(a);
    const y = norm(b);
    return x !== "" && y !== "" && (x.includes(y) || y.includes(x));
};

const PLACE_ALIASES: Record<string, string[]> = {
    us: ["united states", "usa", "u.s."],
    usa: ["united states", "us", "u.s."],
    uk: ["united kingdom", "england", "great britain"],
    uae: ["united arab emirates", "dubai", "abu dhabi"],
};

function placeMatches(place: string, location: string): boolean {
    const p = norm(place);
    const words = new Set(norm(location).split(/[\s,]+/));
    if (p.length <= 3) {
        // "US", "UK": a whole word in the location, or one of its spellings.
        return words.has(p) || (PLACE_ALIASES[p] ?? []).some((alias) => norm(location).includes(alias));
    }
    return overlaps(place, location);
}

const inRange = (value: number, range: Range) =>
    (range.min === undefined || value >= range.min) && (range.max === undefined || value <= range.max);

function titleStatus(titles: string[], facts: LeadFacts): FitStatus {
    if (!facts.jobTitle && !facts.seniority) return "unknown";
    const said = [facts.jobTitle, facts.seniority].filter((v): v is string => !!v);
    return titles.some((t) => said.some((s) => norm(s).includes(norm(t)))) ? "match" : "miss";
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

export function scoreIcpFit(profile: IcpProfile, facts: LeadFacts): IcpFit {
    const parts: FitPart[] = [];
    const add = (dimension: FitDimension, status: FitStatus) => parts.push({ dimension, status });

    if (profile.industries.length) {
        add("industry", !facts.industry ? "unknown" : profile.industries.some((i) => overlaps(i, facts.industry!)) ? "match" : "miss");
    }
    if (profile.employees) {
        add("employees", facts.employees === undefined ? "unknown" : inRange(facts.employees, profile.employees) ? "match" : "miss");
    }
    if (profile.revenue) {
        add("revenue", facts.revenue === undefined ? "unknown" : inRange(facts.revenue, profile.revenue) ? "match" : "miss");
    }
    if (profile.geographies.length) {
        add("geography", !facts.location ? "unknown" : profile.geographies.some((g) => placeMatches(g, facts.location!)) ? "match" : "miss");
    }
    if (profile.roles.length) add("role", titleStatus(profile.roles, facts));
    if (profile.budgetOwners.length) add("budgetOwner", titleStatus(profile.budgetOwners, facts));
    if (profile.challengeSignals.length) add("challenge", signalStatus(profile.challengeSignals, facts.signals));
    if (profile.triggerSignals.length) add("trigger", signalStatus(profile.triggerSignals, facts.signals));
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
    lead: { jobTitle?: string | null; location?: string | null; enrichedData?: unknown },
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
    lead: { jobTitle?: string | null; location?: string | null; enrichedData?: unknown },
    now: Date = new Date(),
): { icpFitScore: number | null; enrichedData: Record<string, unknown> } {
    const result = scoreLeadAgainstCriteria(criteria, lead);
    const stored: StoredIcpFit = { ...result, icpId, scoredAt: now.toISOString() };
    return { icpFitScore: result.fit, enrichedData: { ...obj(lead.enrichedData), icpFit: stored } };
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
    lead: { jobTitle?: string | null; location?: string | null; enrichedData?: unknown; intentScore?: number | null },
): LeadFitView | null {
    if (!icp) return null;
    const profile = readIcpProfile(icp.criteria);
    const facts = leadFactsFrom(lead);
    const result = scoreIcpFit(profile, facts);
    const checkedAt = obj(obj(lead.enrichedData)["websiteSignals"])["checkedAt"];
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
