"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import useSWR from "swr";
import { toast } from "sonner";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { Button } from "@/components/ui/button";
import { netjanaFindEmails, netjanaOptions, netjanaSearch, type Criteria, type EmailsFound, type Preview } from "@/components/netjana/netjana";

type Added = { created: number; filled: number; unchanged: number; doNotContact: number; unusable: number };

const fieldClass = "h-9 w-full rounded-md border border-input bg-background px-3 text-sm";

export default function NetjanaLeadsPage() {
    const params = useSearchParams();
    const { data: options, error, mutate } = useSWR("netjana-options", netjanaOptions);
    const [campaignId, setCampaignId] = useState(params.get("campaignId") ?? "");
    const [icpId, setIcpId] = useState("");
    const [criteria, setCriteria] = useState<Criteria>({ industry: "", role: "", location: "" });
    const [preview, setPreview] = useState<Preview | null>(null);
    const [added, setAdded] = useState<Added | null>(null);
    const [busy, setBusy] = useState(false);
    const [emails, setEmails] = useState<EmailsFound | null>(null);
    const [includeNeedsReview, setIncludeNeedsReview] = useState(false);

    const run = async (work: () => Promise<void>) => {
        setBusy(true);
        try {
            await work();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "NetJana search failed");
        } finally {
            setBusy(false);
        }
    };

    const find = (search: Criteria) => run(async () => {
        setAdded(null);
        setPreview(await netjanaSearch<Preview>(search));
    });

    // Choosing a campaign or ICP fills the search and runs it.
    const chooseIcp = (id: string) => {
        setIcpId(id);
        if (!options?.connected) return;
        const icp = options.icps.find((i) => i.id === id);
        if (!icp) return;
        const next = icp.search;
        setCriteria(next);
        setPreview(null);
        if (next.industry || next.role || next.location) void find(next);
    };

    useEffect(() => {
        if (!options?.connected || !campaignId || icpId) return;
        const campaign = options.campaigns.find((c) => c.id === campaignId);
        if (campaign?.icpId) chooseIcp(campaign.icpId);
    }, [options, campaignId]);

    if (error) return <p className="text-sm text-muted-foreground">Could not load this page. Try again later.</p>;
    if (!options) return <p className="text-sm text-muted-foreground">Loading…</p>;
    if (!options.connected) {
        return (
            <div className="max-w-4xl mx-auto space-y-4">
                <SectionHeader title="Find in NetJana" subtitle="NetJana isn't connected for this workspace." />
                <Link href="/leads" className="text-sm underline">Back to leads</Link>
            </div>
        );
    }

    const adding = preview ? preview.ready + (includeNeedsReview ? preview.needsReview : 0) : 0;

    const add = () => run(async () => {
        const result = await netjanaSearch<Added>({ ...criteria, action: "import", campaignId, includeNeedsReview });
        setAdded(result);
        void mutate();
        toast.success(result.created === 1 ? "1 lead added" : `${result.created} leads added`);
    });

    const findEmails = () => run(async () => {
        setEmails(await netjanaFindEmails());
        await mutate();
    });

    const set = (key: keyof Criteria) => (e: React.ChangeEvent<HTMLInputElement>) => {
        setCriteria({ ...criteria, [key]: e.target.value });
        setPreview(null);
    };

    return (
        <div className="max-w-4xl mx-auto space-y-6 pb-12">
            <SectionHeader title="Find in NetJana" subtitle="Search your NetJana contacts with your ideal customer profile, then add the matches as leads." />

            <form
                onSubmit={(e) => { e.preventDefault(); void find(criteria); }}
                className="rounded-lg border bg-card p-4"
            >
                {/* Locked while working, so the matches shown are always for the search shown. */}
                <fieldset disabled={busy} className="grid gap-4 md:grid-cols-2">
                <label className="space-y-1 text-sm">
                    <span className="font-medium">Campaign (optional)</span>
                    <select className={fieldClass} value={campaignId} onChange={(e) => { setCampaignId(e.target.value); setIcpId(""); }}>
                        <option value="">No campaign</option>
                        {options.campaigns.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                    </select>
                </label>
                <label className="space-y-1 text-sm">
                    <span className="font-medium">Ideal customer profile</span>
                    <select className={fieldClass} value={icpId} onChange={(e) => chooseIcp(e.target.value)}>
                        <option value="">Choose…</option>
                        {options.icps.map((i) => <option key={i.id} value={i.id}>{i.name}</option>)}
                    </select>
                </label>
                <label className="space-y-1 text-sm">
                    <span className="font-medium">Industry</span>
                    <input className={fieldClass} value={criteria.industry} onChange={set("industry")} placeholder="Retail, Logistics" />
                </label>
                <label className="space-y-1 text-sm">
                    <span className="font-medium">Role, department or seniority</span>
                    <input className={fieldClass} value={criteria.role} onChange={set("role")} placeholder="Facility, Procurement" />
                </label>
                <label className="space-y-1 text-sm">
                    <span className="font-medium">Location</span>
                    <input className={fieldClass} value={criteria.location} onChange={set("location")} placeholder="Pune, Mumbai" />
                </label>
                <div className="self-end">
                    <Button type="submit" disabled={busy || !(criteria.industry || criteria.role || criteria.location)}>
                        {busy ? "Working…" : "Search NetJana"}
                    </Button>
                </div>
                <p className="md:col-span-2 text-xs text-muted-foreground">Separate several values with commas. Any one value in a box matches; every filled box must match. Company size is not searched.</p>
                </fieldset>
            </form>

            {preview && (
                <div className="rounded-lg border bg-card p-4 space-y-3 text-sm">
                    <p className="font-medium">
                        {preview.total} match: {preview.ready} ready to add, {preview.needsReview} to review in NetJana, {preview.missingEmail} without an email, {preview.missingPhone} without a phone.
                    </p>
                    {preview.missingEmail > 0 && (
                        <p className="text-muted-foreground">
                            Looking up the {preview.missingEmail} missing {preview.missingEmail === 1 ? "email" : "emails"} would use up to {preview.missingEmail} {preview.missingEmail === 1 ? "credit" : "credits"}. Add them first, then use Find missing emails below.
                        </p>
                    )}
                    {preview.total > preview.fetched && <p className="text-muted-foreground">Only the first {preview.fetched} are used. Narrow the search to reach the rest.</p>}
                    {preview.sample.length > 0 && (
                        <div className="overflow-x-auto">
                            <table className="w-full text-left text-xs">
                                <thead className="text-muted-foreground">
                                    <tr>{["Name", "Job title", "Company", "Group", "Industry", "Location", "Email"].map((h) => <th key={h} className="py-1 pr-3">{h}</th>)}</tr>
                                </thead>
                                <tbody>
                                    {preview.sample.map((p) => (
                                        <tr key={p.id} className="border-t border-border">
                                            {[p.full_name, p.custom?.["job_title"] ?? p.department, p.company, p.group, p.industry, p.location, p.email].map((cell, i) => (
                                                <td key={i} className="py-1 pr-3">{cell || "—"}</td>
                                            ))}
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                    )}
                    <p className="text-xs text-muted-foreground">
                        Added leads have no consent on record and nothing is sent to them. People on your do-not-contact list are skipped.
                    </p>
                    {preview.needsReview > 0 && (
                        <label className="flex items-center gap-2 text-xs">
                            <input type="checkbox" checked={includeNeedsReview} onChange={(e) => setIncludeNeedsReview(e.target.checked)} />
                            Also add the {preview.needsReview} still to review (for example, no email yet)
                        </label>
                    )}
                    <Button type="button" onClick={() => void add()} disabled={busy || adding === 0}>
                        Add {adding} to leads
                    </Button>
                </div>
            )}

            {added && (
                <div role="status" className="rounded-lg border bg-card p-4 text-sm space-y-2">
                    <p className="font-medium">
                        {added.created} added, {added.filled} updated, {added.unchanged} already up to date, {added.doNotContact} on do-not-contact.
                    </p>
                    <Link href="/leads" className="underline">View leads</Link>
                </div>
            )}

            {(options.missingEmail > 0 || emails) && (
                <div className="rounded-lg border bg-card p-4 text-sm space-y-2">
                    <p className="font-medium">
                        {options.missingEmail} {options.missingEmail === 1 ? "imported lead has" : "imported leads have"} no email yet.
                    </p>
                    <p className="text-muted-foreground">Looked up through Hunter, 10 at a time. 1 credit for each email found, nothing otherwise.</p>
                    {options.missingEmail > 0 && (
                        <Button type="button" onClick={() => void findEmails()} disabled={busy}>
                            {busy ? "Working…" : `Find ${Math.min(options.missingEmail, 10)} missing ${options.missingEmail === 1 ? "email" : "emails"}`}
                        </Button>
                    )}
                    {emails && (
                        <p role="status">
                            {emails.found} found, {emails.notFound} not found, {emails.creditsUsed} {emails.creditsUsed === 1 ? "credit" : "credits"} used.
                            {emails.alreadyHeld > 0 ? ` ${emails.alreadyHeld} already in your leads.` : ""}
                            {emails.doNotContact > 0 ? ` ${emails.doNotContact} on do-not-contact.` : ""}
                            {emails.failed > 0 ? ` ${emails.failed} could not be checked; try again.` : ""}
                            {emails.outOfCredits ? " You are out of credits." : ""}
                        </p>
                    )}
                </div>
            )}
        </div>
    );
}
