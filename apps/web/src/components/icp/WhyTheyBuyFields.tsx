"use client";

import { useId } from "react";
import { DECISION_PROCESSES, DECISION_PROCESS_LABELS, SIGNAL_KEYS, SIGNAL_LABELS, type SignalKey } from "@/lib/icpScoring";
import { whyTheyBuyError, type WhyTheyBuyForm } from "@/modules/icp-builder/whyTheyBuy";

const field = "w-full bg-muted border border-border rounded-lg px-3 py-2 text-sm text-foreground focus:outline-none focus:border-primary/50";
const CHALLENGE_CHOICES: SignalKey[] = ["no_online_booking", "no_structured_data", "blog_stale", "blocks_ai_crawlers", "has_contact_form"];
const TRIGGER_CHOICES: SignalKey[] = ["hiring_open_roles", "self_stated_funding", "running_ads"];

function SignalPicks({ label, help, choices, value, onChange }: {
    label: string;
    help: string;
    choices: SignalKey[];
    value: SignalKey[];
    onChange: (next: SignalKey[]) => void;
}) {
    return (
        <fieldset>
            <legend className="block text-sm font-medium text-foreground mb-1">{label}</legend>
            <p className="text-xs text-muted-foreground mb-2">{help}</p>
            <div className="flex flex-wrap gap-2">
                {choices.filter((k) => (SIGNAL_KEYS as readonly string[]).includes(k)).map((key) => {
                    const on = value.includes(key);
                    return (
                        <label key={key} className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs cursor-pointer has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary/60 has-[:focus-visible]:ring-offset-1 ${on ? "border-primary bg-primary/10 text-foreground" : "border-border text-muted-foreground"}`}>
                            <input
                                type="checkbox"
                                className="sr-only"
                                checked={on}
                                onChange={() => onChange(on ? value.filter((k) => k !== key) : [...value, key])}
                            />
                            {SIGNAL_LABELS[key]}
                        </label>
                    );
                })}
            </div>
        </fieldset>
    );
}

function RangeInputs({ label, help, min, max, onMin, onMax, placeholder }: {
    label: string;
    help?: string;
    min: string;
    max: string;
    onMin: (v: string) => void;
    onMax: (v: string) => void;
    placeholder: [string, string];
}) {
    return (
        <div>
            <span className="block text-sm font-medium text-foreground mb-1">{label}</span>
            <div className="flex items-center gap-2">
                <input aria-label={`${label} from`} inputMode="numeric" className={field} placeholder={placeholder[0]} value={min} onChange={(e) => onMin(e.target.value)} />
                <span className="text-muted-foreground text-sm">to</span>
                <input aria-label={`${label} up to`} inputMode="numeric" className={field} placeholder={placeholder[1]} value={max} onChange={(e) => onMax(e.target.value)} />
            </div>
            {help ? <p className="text-xs text-muted-foreground mt-1">{help}</p> : null}
        </div>
    );
}

/** Revenue and the "why they buy" parts of an ICP. Signals come from NetJana reading the company's own website. */
export function WhyTheyBuyFields({ value, onChange }: { value: WhyTheyBuyForm; onChange: (next: WhyTheyBuyForm) => void }) {
    const set = <K extends keyof WhyTheyBuyForm>(key: K, v: WhyTheyBuyForm[K]) => onChange({ ...value, [key]: v });
    // Each form on the page (new profile, every saved profile) needs its own ids for its labels.
    const id = useId();
    const error = whyTheyBuyError(value);
    return (
        <div className="space-y-4">
            <RangeInputs
                label="Annual revenue (USD)"
                min={value.revenueMin}
                max={value.revenueMax}
                onMin={(v) => set("revenueMin", v)}
                onMax={(v) => set("revenueMax", v)}
                placeholder={["1,000,000", "50,000,000"]}
            />
            <SignalPicks
                label="Signs they have the problem"
                help="Read from the company's website. Any one of these counts."
                choices={CHALLENGE_CHOICES}
                value={value.challengeSignals}
                onChange={(v) => set("challengeSignals", v)}
            />
            <SignalPicks
                label="Signs they may buy now"
                help="A buying trigger. Any one of these counts."
                choices={TRIGGER_CHOICES}
                value={value.triggerSignals}
                onChange={(v) => set("triggerSignals", v)}
            />
            <RangeInputs
                label="Tech maturity"
                help="How many website and marketing tools their site uses."
                min={value.techMin}
                max={value.techMax}
                onMin={(v) => set("techMin", v)}
                onMax={(v) => set("techMax", v)}
                placeholder={["2", "15"]}
            />
            {error ? <p role="alert" className="text-xs text-destructive">{error}</p> : null}
            <div>
                <label className="block text-sm font-medium text-foreground mb-1" htmlFor={`${id}-owners`}>Who holds the budget</label>
                <input id={`${id}-owners`} className={field} placeholder="e.g. CFO, VP Marketing" value={value.budgetOwners} onChange={(e) => set("budgetOwners", e.target.value)} />
                <p className="text-xs text-muted-foreground mt-1">Titles that sign off, when they differ from the people who use your product.</p>
            </div>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                    <label className="block text-sm font-medium text-foreground mb-1" htmlFor={`${id}-decision`}>How they decide</label>
                    <select id={`${id}-decision`} className={field} value={value.decisionProcess} onChange={(e) => set("decisionProcess", e.target.value as WhyTheyBuyForm["decisionProcess"])}>
                        <option value="">Not sure</option>
                        {DECISION_PROCESSES.map((d) => <option key={d} value={d}>{DECISION_PROCESS_LABELS[d]}</option>)}
                    </select>
                </div>
                <div>
                    <label className="block text-sm font-medium text-foreground mb-1" htmlFor={`${id}-deal`}>Typical first-year deal (USD)</label>
                    <input id={`${id}-deal`} inputMode="numeric" className={field} placeholder="e.g. 12,000" value={value.dealValue} onChange={(e) => set("dealValue", e.target.value)} />
                </div>
            </div>
        </div>
    );
}
