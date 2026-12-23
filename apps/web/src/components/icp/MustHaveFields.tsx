"use client";

import { readIcpProfile, scoreIcpFit } from "../../../../../packages/db/icpFit";
import { MUST_HAVES, namesTitle, type MustHave } from "../../../../../packages/db/leadCheck";

const LABELS: Record<MustHave, string> = { role: "Role", geography: "Place", industry: "Industry", employees: "Company size" };

export const MUST_HAVES_HELP = "A lead that is known to be wrong on a ticked item is rejected.";

/** Read the way the lead check reads it: a must-have the audience does not name is skipped there. */
export function namesMustHave(criteria: unknown, must: MustHave): boolean {
    return must === "role" ? namesTitle(criteria) : scoreIcpFit(readIcpProfile(criteria), {}).parts.some((p) => p.dimension === must);
}

/** Which parts of an audience a lead must not be wrong on (criteria.mustHaves). */
export function MustHaveFields({ audience, criteria, value, onChange }: { audience?: string; criteria: unknown; value: MustHave[]; onChange: (next: MustHave[]) => void }) {
    return (
        <fieldset className="flex flex-wrap items-center gap-x-4 gap-y-2">
            <legend className="mb-1 block text-sm font-medium text-foreground">Must-haves{audience ? <span className="sr-only"> for {audience}</span> : null}</legend>
            {MUST_HAVES.map((must) => {
                const on = value.includes(must);
                return (
                    <label key={must} className="flex cursor-pointer items-center gap-2 text-sm text-foreground">
                        <input type="checkbox" className="h-4 w-4 accent-primary" checked={on} onChange={() => onChange(on ? value.filter((m) => m !== must) : MUST_HAVES.filter((m) => m === must || value.includes(m)))} />
                        <span>{LABELS[must]}{on && !namesMustHave(criteria, must) ? <span className="text-xs text-muted-foreground"> (not set, no effect yet)</span> : null}</span>
                    </label>
                );
            })}
        </fieldset>
    );
}
