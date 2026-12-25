"use client";

import { useState } from "react";
import Link from "next/link";
import useSWR from "swr";
import { toast } from "sonner";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { Button } from "@/components/ui/button";
import { getBrowserApiUrl } from "@/lib/api/browserBase";

type Options =
    | { enabled: false }
    | {
        enabled: true;
        cities: string[];
        terms: string[];
        radiusKm: { default: number; max: number };
        dailyCap: number;
        remainingToday: number;
        attribution: string;
    };

type Result = {
    city: string;
    created: number;
    alreadyInLeads: number;
    overCap: number;
    remainingToday: number;
    truncated: boolean;
    stats: { total: number; withWebsite: number; withPhone: number; withEmail: number };
    attribution: string;
};

const fetcher = async (url: string) => {
    const res = await fetch(url);
    if (!res.ok) throw new Error("Could not load discovery options");
    return res.json();
};

const fieldClass = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm";

export default function DiscoverLeadsPage() {
    const { data, error, mutate } = useSWR<Options>(getBrowserApiUrl("/discovery/osm"), fetcher);
    const [term, setTerm] = useState("");
    const [city, setCity] = useState("");
    const [radiusKm, setRadiusKm] = useState<number | null>(null);
    const [searching, setSearching] = useState(false);
    const [result, setResult] = useState<Result | null>(null);

    if (error) return <p className="text-sm text-muted-foreground">Could not load this page. Try again later.</p>;
    if (!data) return <p className="text-sm text-muted-foreground">Loading…</p>;
    if (!data.enabled) {
        return (
            <div className="max-w-3xl mx-auto space-y-4">
                <SectionHeader title="Discover local businesses" subtitle="This feature isn't turned on yet." />
                <Link href="/leads" className="text-sm underline">Back to leads</Link>
            </div>
        );
    }

    const radius = radiusKm ?? data.radiusKm.default;

    const search = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!term || !city) return;
        setSearching(true);
        setResult(null);
        try {
            const res = await fetch(getBrowserApiUrl("/discovery/osm"), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ term, city, radiusKm: radius }),
            });
            const body = await res.json().catch(() => null);
            if (!res.ok) throw new Error(body?.error || "Search failed");
            setResult(body);
            toast.success(body.created === 1 ? "1 lead added" : `${body.created} leads added`);
            void mutate();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Search failed");
        } finally {
            setSearching(false);
        }
    };

    return (
        <div className="max-w-3xl mx-auto space-y-6 pb-12">
            <SectionHeader
                title="Discover local businesses"
                subtitle="Find businesses of one type around a city from OpenStreetMap and add them as leads."
            />

            <div className="rounded-lg border bg-card p-4 text-sm text-muted-foreground space-y-2">
                <p>
                    Coverage varies: many businesses on OpenStreetMap have no website, phone or email listed. New leads are not added
                    to any campaign and nothing is sent to them.
                </p>
                <p>
                    These details were published by OpenStreetMap contributors, not by the businesses, so the leads have no consent on
                    record. Get consent before contacting them.
                </p>
                <p>
                    Your team can add {data.dailyCap} leads a day this way; {data.remainingToday} left today.
                </p>
            </div>

            <form data-write onSubmit={search} className="rounded-lg border bg-card p-4 grid gap-4 md:grid-cols-3">
                <label className="space-y-1 text-sm">
                    <span className="font-medium">Business type</span>
                    <select className={fieldClass} value={term} onChange={e => setTerm(e.target.value)} required>
                        <option value="">Choose…</option>
                        {data.terms.map(t => <option key={t} value={t}>{t.charAt(0).toUpperCase() + t.slice(1)}</option>)}
                    </select>
                </label>
                <label className="space-y-1 text-sm">
                    <span className="font-medium">City</span>
                    <select className={fieldClass} value={city} onChange={e => setCity(e.target.value)} required>
                        <option value="">Choose…</option>
                        {data.cities.map(c => <option key={c} value={c}>{c}</option>)}
                    </select>
                </label>
                <label className="space-y-1 text-sm">
                    <span className="font-medium">Radius (km)</span>
                    <input
                        className={fieldClass}
                        type="number"
                        min={1}
                        max={data.radiusKm.max}
                        value={radius}
                        onChange={e => setRadiusKm(Number(e.target.value))}
                        required
                    />
                </label>
                <div className="md:col-span-3">
                    <Button type="submit" disabled={searching || !term || !city || data.remainingToday === 0}>
                        {searching ? "Searching…" : "Find and add leads"}
                    </Button>
                </div>
            </form>

            {result && (
                <div className="rounded-lg border bg-card p-4 text-sm space-y-2">
                    <p className="font-medium">
                        {result.stats.total} found around {result.city}: {result.created} added, {result.alreadyInLeads} already in your leads
                        {result.overCap > 0 ? `, ${result.overCap} not added (daily limit reached)` : ""}.
                    </p>
                    <p className="text-muted-foreground">
                        Of all found: {result.stats.withWebsite} with a website, {result.stats.withPhone} with a phone,{" "}
                        {result.stats.withEmail} with an email.
                        {result.truncated ? " Only the first part of the results was used; try a smaller radius." : ""}
                    </p>
                    <Link href="/leads" className="underline">View leads</Link>
                </div>
            )}

            <p className="text-xs text-muted-foreground">
                Data {data.attribution}, available under the{" "}
                <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer" className="underline">Open Database License</a>.
            </p>
        </div>
    );
}
