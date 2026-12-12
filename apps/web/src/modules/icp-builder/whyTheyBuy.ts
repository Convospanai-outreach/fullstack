// The "why they buy" half of an ICP, as the form edits it and as criteria stores it
// (read back by packages/db/icpFit.ts readIcpProfile).
import {
    DECISION_PROCESSES,
    DEFAULT_CHALLENGE_SIGNALS,
    DEFAULT_TRIGGER_SIGNALS,
    readIcpProfile,
    type DecisionProcess,
    type Range,
    type SignalKey,
} from "@/lib/icpScoring";

export interface WhyTheyBuyForm {
    revenueMin: string;
    revenueMax: string;
    challengeSignals: SignalKey[];
    triggerSignals: SignalKey[];
    techMin: string;
    techMax: string;
    budgetOwners: string;
    decisionProcess: DecisionProcess | "";
    dealValue: string;
}

export const EMPTY_WHY_THEY_BUY: WhyTheyBuyForm = {
    revenueMin: "",
    revenueMax: "",
    challengeSignals: [...DEFAULT_CHALLENGE_SIGNALS],
    triggerSignals: [...DEFAULT_TRIGGER_SIGNALS],
    techMin: "",
    techMax: "",
    budgetOwners: "",
    decisionProcess: "",
    dealValue: "",
};

// Commas only where they group thousands (1,200,000) or lakhs (12,00,000), so "$12,00" is a typo.
const AMOUNT = /^\$?(\d+|\d{1,3}(,\d{3})+|\d{1,2}(,\d{2})*,\d{3})(\.\d+)?$/;

const toNumber = (text: string): number | undefined => {
    const written = text.replace(/\s/g, "");
    const n = AMOUNT.test(written) ? Number(written.replace(/[,$]/g, "")) : undefined;
    // Past JavaScript's range it would be Infinity, which saves as null and clears the value.
    return Number.isFinite(n) ? n : undefined;
};

function range(min: string, max: string): Range | undefined {
    const lo = toNumber(min);
    const hi = toNumber(max);
    if (lo === undefined && hi === undefined) return undefined;
    return { ...(lo !== undefined ? { min: lo } : {}), ...(hi !== undefined ? { max: hi } : {}) };
}

// Never exponent notation: the form's own check would reject it.
const text = (n: number | undefined) => (n === undefined ? "" : n.toLocaleString("en-US", { useGrouping: false, maximumSignificantDigits: 21 }));

const NUMBER_FIELDS = [
    ["revenueMin", "Annual revenue"],
    ["revenueMax", "Annual revenue"],
    ["techMin", "Tech maturity"],
    ["techMax", "Tech maturity"],
    ["dealValue", "Typical first-year deal"],
] as const;

/**
 * What is wrong with the form, or null. A filled number field must hold a number, because an
 * unreadable one would save as blank and clear the stored value. A range must not end below its start.
 */
export function whyTheyBuyError(form: WhyTheyBuyForm): string | null {
    const unreadable = NUMBER_FIELDS.find(([field]) => form[field].trim() !== "" && toNumber(form[field]) === undefined);
    if (unreadable) return `${unreadable[1]}: enter a number of 0 or more, or leave it blank.`;
    const reversed = (min: string, max: string) => {
        const lo = toNumber(min);
        const hi = toNumber(max);
        return lo !== undefined && hi !== undefined && lo > hi;
    };
    if (reversed(form.revenueMin, form.revenueMax)) return "Annual revenue: the first number must not be above the second.";
    if (reversed(form.techMin, form.techMax)) return "Tech maturity: the first number must not be above the second.";
    return null;
}

/** The criteria keys this form owns. An empty field is saved as null so an edit can clear it. */
export function whyTheyBuyCriteria(form: WhyTheyBuyForm): Record<string, unknown> {
    const owners = form.budgetOwners.split(/[,;]/).map((t) => t.trim()).filter(Boolean).slice(0, 6);
    const deal = toNumber(form.dealValue);
    return {
        revenue: range(form.revenueMin, form.revenueMax) ?? null,
        challengeSignals: form.challengeSignals,
        triggerSignals: form.triggerSignals,
        techMaturity: range(form.techMin, form.techMax) ?? null,
        budgetOwners: owners,
        decisionProcess: (DECISION_PROCESSES as readonly string[]).includes(form.decisionProcess) ? form.decisionProcess : null,
        dealValue: deal !== undefined && deal > 0 ? deal : null,
    };
}

/** A saved ICP's criteria as the form. Signals are empty, not the defaults, when the ICP picked none. */
export function whyTheyBuyForm(criteria: unknown): WhyTheyBuyForm {
    const p = readIcpProfile(criteria);
    return {
        revenueMin: text(p.revenue?.min),
        revenueMax: text(p.revenue?.max),
        challengeSignals: p.challengeSignals,
        triggerSignals: p.triggerSignals,
        techMin: text(p.techMaturity?.min),
        techMax: text(p.techMaturity?.max),
        budgetOwners: p.budgetOwners.join(", "),
        decisionProcess: p.decisionProcess ?? "",
        dealValue: text(p.dealValue),
    };
}
