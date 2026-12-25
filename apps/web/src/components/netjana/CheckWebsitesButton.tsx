"use client";

import { useState } from "react";
import useSWR from "swr";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { getBrowserApiUrl } from "@/lib/api/browserBase";
import { netjanaOptions } from "./netjana";

type Round = { companies: number; companiesChecked: number; companiesUnreadable: number; companiesLeft: number; leadsUpdated: number };

// NetJana reads a few new sites per request, so one click makes several requests. It stops when no
// company is left unchecked, or when a request left as many as before (NetJana's plan limit was reached).
const MAX_ROUNDS = 15;

/** Asks NetJana what the campaign's companies' websites show, then re-scores the leads' ICP fit. */
export function CheckWebsitesButton({ campaignId, onDone }: { campaignId: string; onDone?: () => void }) {
    const { data } = useSWR("netjana-options", netjanaOptions);
    const [busy, setBusy] = useState(false);
    if (!data?.connected) return null;

    async function run() {
        setBusy(true);
        let checked = 0;
        let unreadable = 0;
        let updated = 0;
        let left = Number.POSITIVE_INFINITY;
        try {
            for (let round = 0; round < MAX_ROUNDS; round++) {
                const res = await fetch(getBrowserApiUrl("/netjana/signals"), {
                    method: "POST",
                    headers: { "Content-Type": "application/json" },
                    body: JSON.stringify({ campaignId }),
                });
                const body = (await res.json().catch(() => ({}))) as Partial<Round> & { error?: string };
                if (!res.ok) throw new Error(body.error || "NetJana did not answer");
                checked += body.companiesChecked ?? 0;
                unreadable += body.companiesUnreadable ?? 0;
                updated += body.leadsUpdated ?? 0;
                const before = left;
                left = body.companiesLeft ?? 0;
                if (!left || left >= before) break;
            }
            const parts = [`Checked ${checked} companies; ${updated} leads re-scored`];
            if (unreadable) parts.push(`${unreadable} sites could not be read`);
            if (left) parts.push(`${left} still to check (run again, or NetJana's plan limit was reached)`);
            toast.success(parts.join(". "));
            onDone?.();
        } catch (error) {
            toast.error(error instanceof Error ? error.message : "NetJana did not answer");
        } finally {
            setBusy(false);
        }
    }

    return (
        <Button type="button" variant="outline" size="sm" data-write onClick={run} disabled={busy} title="Read the companies' own websites for the ICP's signs, then re-score fit">
            {busy ? <Loader2 className="mr-1 h-3.5 w-3.5 animate-spin" /> : null}
            Check websites
        </Button>
    );
}
