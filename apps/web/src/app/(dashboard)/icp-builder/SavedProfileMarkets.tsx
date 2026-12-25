"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/Input";
import { GlassCard } from "@/components/ui/GlassCard";
import { getBrowserApiBase } from "@/lib/api/browserBase";
import { MUST_HAVES_HELP, MustHaveFields, namesMustHave } from "@/components/icp/MustHaveFields";
import { WhyTheyBuyFields } from "@/components/icp/WhyTheyBuyFields";
import { whyTheyBuyCriteria, whyTheyBuyError, whyTheyBuyForm, type WhyTheyBuyForm } from "@/modules/icp-builder/whyTheyBuy";
import { mustHavesOf, type MustHave } from "../../../../../../packages/db/leadCheck";

type SavedIcp = { id: string; name: string; criteria?: Record<string, unknown> | null };

const asList = (text: string) => text.split(/[,;]/).map((t) => t.trim()).filter(Boolean);
const asText = (v: unknown) => (Array.isArray(v) ? v.join(", ") : typeof v === "string" ? v : "");

// Saved profiles made before Target Markets existed have none. Setting them here lets email drafts,
// drip and playbooks write for the right market. "Why they buy" edits the fit parts the same way.
// Only those keys change; the rest of the criteria is kept, and the profile's leads are re-scored.
export default function SavedProfileMarkets() {
    const [icps, setIcps] = useState<SavedIcp[]>([]);
    const [values, setValues] = useState<Record<string, string>>({});
    const [savingId, setSavingId] = useState<string | null>(null);
    const [why, setWhy] = useState<Record<string, WhyTheyBuyForm>>({});
    const [openId, setOpenId] = useState<string | null>(null);
    // Only a profile whose "Why they buy" was changed has those keys written.
    const [edited, setEdited] = useState<Set<string>>(new Set());
    // Only the profiles whose must-haves were ticked or unticked here and not saved yet.
    const [ticks, setTicks] = useState<Record<string, MustHave[]>>({});
    // Only for a profile that names no job title: its leads cannot be checked until it does.
    const [titles, setTitles] = useState<Record<string, string>>({});

    useEffect(() => {
        fetch(getBrowserApiBase() + "/icp-builder/list")
            .then((r) => r.json())
            .then((data) => {
                const list: SavedIcp[] = Array.isArray(data?.icps) ? data.icps : [];
                setIcps(list);
                setValues(Object.fromEntries(list.map((i) => [i.id, asText(i.criteria?.["geographies"] ?? i.criteria?.["geography"])])));
                setWhy(Object.fromEntries(list.map((i) => [i.id, whyTheyBuyForm(i.criteria)])));
            })
            .catch(() => undefined);
    }, []);

    /** The profile with what was typed here. */
    const edit = (icp: SavedIcp) => ({
        ...(icp.criteria ?? {}),
        geographies: asList(values[icp.id] ?? ""),
        ...(titles[icp.id]?.trim() ? { buyerTitles: asList(titles[icp.id]!) } : {}),
    });

    async function save(icp: SavedIcp) {
        setSavingId(icp.id);
        try {
            const whyForm = edited.has(icp.id) ? why[icp.id] : undefined;
            const problem = whyForm ? whyTheyBuyError(whyForm) : null;
            if (problem) {
                toast.error(problem);
                return;
            }
            const mustHaves = ticks[icp.id];
            const criteria: Record<string, unknown> = { ...edit(icp), ...(whyForm ? whyTheyBuyCriteria(whyForm) : {}), ...(mustHaves ? { mustHaves } : {}) };
            // Left out unless ticked here: the API then keeps the stored ones, so a tab opened earlier cannot undo them.
            const { mustHaves: _stored, ...rest } = criteria;
            const res = await fetch(getBrowserApiBase() + `/icp-builder/${encodeURIComponent(icp.id)}`, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ criteria: mustHaves ? criteria : rest }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok || data?.ok === false) throw new Error(data?.error || "Failed to save profile");
            setIcps((list) => list.map((i) => (i.id === icp.id ? { ...i, criteria } : i)));
            // Written: a later save leaves them out again, unless they were ticked anew meanwhile.
            setTicks(({ [icp.id]: now, ...others }) => (now && now !== mustHaves ? { ...others, [icp.id]: now } : others));
            toast.success("Profile saved; its leads are being re-scored");
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "Failed to save profile");
        } finally {
            setSavingId(null);
        }
    }

    if (!icps.length) return null;
    return (
        <GlassCard className="p-6 space-y-3">
            <h2 className="text-lg font-semibold">Your saved profiles</h2>
            <p className="text-sm text-muted-foreground">Set target markets so emails, drips and playbooks use the right spelling and tone, and why each profile buys so lead fit counts it. {MUST_HAVES_HELP} <Link href="/leads/checks" className="text-primary hover:underline">See the lead check</Link></p>
            {icps.map((icp) => (
                <div key={icp.id} className="space-y-3 border-t border-border pt-3">
                <div className="flex flex-wrap items-center gap-2 sm:flex-nowrap">
                    <span className="w-full truncate text-sm sm:w-48 sm:shrink-0">{icp.name}</span>
                    <Input
                        value={values[icp.id] ?? ""}
                        onChange={(e) => setValues({ ...values, [icp.id]: e.target.value })}
                        placeholder="e.g. India, UAE, United Kingdom"
                    />
                    <Button type="button" variant="ghost" size="sm" onClick={() => setOpenId(openId === icp.id ? null : icp.id)} aria-expanded={openId === icp.id}>
                        Why they buy
                    </Button>
                    <Button data-write type="button" variant="outline" size="sm" onClick={() => save(icp)} disabled={savingId === icp.id}>
                        {savingId === icp.id ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : null}
                        Save
                    </Button>
                </div>
                {namesMustHave(icp.criteria, "role") ? null : (
                    <div>
                        <Input
                            aria-label={`Job titles for ${icp.name}`}
                            value={titles[icp.id] ?? ""}
                            onChange={(e) => setTitles({ ...titles, [icp.id]: e.target.value })}
                            placeholder="Job titles, e.g. CTO, VP of Sales"
                        />
                        <p className="mt-1 text-xs text-muted-foreground">This profile names no job title, so its leads cannot be checked.</p>
                    </div>
                )}
                <MustHaveFields audience={icp.name} criteria={edit(icp)} value={ticks[icp.id] ?? mustHavesOf(icp.criteria)} onChange={(v) => setTicks({ ...ticks, [icp.id]: v })} />
                {openId === icp.id && why[icp.id] ? (
                    <div className="rounded-lg border border-border p-4">
                        <WhyTheyBuyFields value={why[icp.id]!} onChange={(v) => { setWhy({ ...why, [icp.id]: v }); setEdited(new Set(edited).add(icp.id)); }} />
                    </div>
                ) : null}
                </div>
            ))}
        </GlassCard>
    );
}
