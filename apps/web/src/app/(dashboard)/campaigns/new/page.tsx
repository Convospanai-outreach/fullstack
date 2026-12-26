"use client";

import { useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { goToNetjana, NetjanaIcpHint, useNetjanaMatches } from "@/components/netjana/NetjanaIcpHint";
import { ArrowLeft, Loader2, Megaphone } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { getBrowserApiUrl } from "@/lib/api/browserBase";
import StrategyPicker from "@/components/campaigns/StrategyPicker";
import { useDripPlaybooks } from "@/components/playbooks/DripPlaybooks";
import type { PreflightBrief } from "@/lib/campaigns/preflight";

const RECOVERABLE_STAGES = ["COLD", "WARM", "HOT", "COORDINATING", "MEETING_CONFIRMED"] as const;

type ICP = { id: string; name: string; criteria?: unknown };

function buildLeadsQuery(stage: string, domain: string) {
    const params = new URLSearchParams({ pipelineState: stage, unassignedOnly: "true", limit: "500" });
    if (domain) params.set("domain", domain);
    return `/api/leads?${params.toString()}`;
}

export default function NewCampaignPage() {
    const router = useRouter();
    const searchParams = useSearchParams();
    const [name, setName] = useState("");
    const [description, setDescription] = useState("");
    const [senderMailboxId, setSenderMailboxId] = useState("");
    const [senders, setSenders] = useState<Array<{ id: string; email: string }>>([]);
    const [submitting, setSubmitting] = useState(false);
    const [draftGenerationMode, setDraftGenerationMode] = useState<"REALTIME" | "BATCH">("REALTIME");
    const [strategies, setStrategies] = useState<string[]>([]);
    const [objective, setObjective] = useState("");
    const [brief, setBrief] = useState<PreflightBrief>({});

    const [targetStageEnabled, setTargetStageEnabled] = useState(false);
    const [stage, setStage] = useState<string>("WARM");
    const [domain, setDomain] = useState("");
    const [matchingCount, setMatchingCount] = useState<number | null>(null);

    const [icps, setIcps] = useState<ICP[]>([]);
    const [icpId, setIcpId] = useState("");
    const [loadingIcps, setLoadingIcps] = useState(true);
    const netjana = useNetjanaMatches(icpId);
    // Only a business profile from the website scan makes the ranking mean anything.
    const drip = useDripPlaybooks();
    const recommended = drip.data?.hasProfile ? drip.data.playbooks.slice(0, 3) : [];

    useEffect(() => {
        const controller = new AbortController();
        fetch(getBrowserApiUrl("/settings/default-sender"), { signal: controller.signal })
            .then(async (response) => {
                if (!response.ok || controller.signal.aborted) return;
                const result = await response.json();
                setSenders(result.choices ?? []);
                setSenderMailboxId(result.mailboxId ?? "");
            }).catch(() => {});
        return () => controller.abort();
    }, []);

    useEffect(() => {
        fetch("/api/proxy/icp-builder/list")
            .then((res) => res.json())
            .then((data) => setIcps(data?.icps || []))
            .catch(() => setIcps([]))
            .finally(() => setLoadingIcps(false));
    }, []);

    useEffect(() => {
        const prefillStage = searchParams.get("stage");
        const prefillDomain = searchParams.get("domain");
        if (prefillStage && (RECOVERABLE_STAGES as readonly string[]).includes(prefillStage)) {
            setTargetStageEnabled(true);
            setStage(prefillStage);
        }
        if (prefillDomain) {
            setDomain(prefillDomain);
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        if (!targetStageEnabled) {
            setMatchingCount(null);
            return;
        }
        let cancelled = false;
        fetch(buildLeadsQuery(stage, domain))
            .then((res) => res.json())
            .then((data) => {
                if (!cancelled) setMatchingCount(typeof data.total === "number" ? data.total : (data.leads?.length ?? 0));
            })
            .catch(() => {
                if (!cancelled) setMatchingCount(null);
            });
        return () => {
            cancelled = true;
        };
    }, [targetStageEnabled, stage, domain]);

    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!name.trim()) {
            toast.error("Campaign name is required.");
            return;
        }
        if (!icpId) {
            toast.error("Select a saved ICP before creating a campaign.");
            return;
        }

        setSubmitting(true);
        try {
            const body: Record<string, unknown> = {
                name: name.trim(),
                description: description.trim() || undefined,
                icpId,
                draftGenerationMode,
            };
            if (senderMailboxId) body["senderMailboxId"] = senderMailboxId;
            if (strategies.length > 0 || objective.trim()) {
                body["strategies"] = strategies;
                body["objective"] = objective;
                if (strategies.includes("S14")) body["preflight"] = brief;
            }

            if (targetStageEnabled) {
                const res = await fetch(buildLeadsQuery(stage, domain));
                const data = await res.json();
                const ids: string[] = (data.leads || []).map((lead: { id: string }) => lead.id);
                body["leads"] = ids;
                body["sourcePipelineStage"] = stage;
                body["targetCount"] = ids.length;
            }

            const res = await fetch("/api/campaigns", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(body),
            });

            const data = await res.json();
            if (!res.ok) {
                throw new Error(data.error || "Failed to create campaign");
            }

            toast.success(`Campaign "${data.name || name}" created successfully!`);
            router.push(goToNetjana(netjana) && data.id ? `/leads/netjana?campaignId=${data.id}` : "/campaigns");
        } catch (err: any) {
            toast.error(err.message || "An unexpected error occurred.");
        } finally {
            setSubmitting(false);
        }
    };

    return (
        <div className="max-w-2xl mx-auto py-8 space-y-6">
            <Link
                href="/campaigns"
                className="inline-flex items-center gap-2 text-xs font-semibold text-muted-foreground hover:text-foreground transition"
            >
                <ArrowLeft className="w-4 h-4" /> Back to Campaigns
            </Link>

            {recommended.length > 0 && (
                <div className="rounded-lg border border-primary/30 bg-primary/5 px-4 py-3 text-sm text-foreground">
                    Want emails that start by themselves when someone signs up or clicks a link? Recommended for you:{" "}
                    <strong>{recommended.map((p) => p.name).join(", ")}</strong>.{" "}
                    <Link href="/playbooks" className="underline font-semibold">See email playbooks</Link>
                </div>
            )}

            <div className="rounded-lg border bg-card text-card-foreground shadow-sm p-6">
                <div className="flex items-center gap-3 mb-6">
                    <div className="p-2 bg-primary/10 rounded-lg text-primary">
                        <Megaphone className="w-5 h-5" />
                    </div>
                    <div>
                        <h2 className="text-xl font-bold text-foreground">Create Outreach Campaign</h2>
                        <p className="text-xs text-muted-foreground mt-1">
                            Create a new campaign workflow to organize leads, copy, and human approvals.
                        </p>
                    </div>
                </div>
                <form data-write onSubmit={handleSubmit} className="space-y-6">
                        {senders.length > 0 && <label className="block space-y-2 text-sm">
                            <span className="block font-semibold">Sender mailbox</span>
                            <select value={senderMailboxId} onChange={(event) => setSenderMailboxId(event.target.value)}
                                className="w-full rounded-lg border border-input bg-background px-4 py-2.5">
                                <option value="">Choose a sender automatically</option>
                                {senders.map(({ id, email }) => <option key={id} value={id}>{email}</option>)}
                            </select>
                        </label>}
                        <div>
                            <label htmlFor={!loadingIcps && icps.length === 0 ? undefined : "campaign-icp"} className="block text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">
                                Target ICP <span className="text-destructive">*</span>
                            </label>
                            {!loadingIcps && icps.length === 0 ? (
                                <p className="rounded-lg border border-warning/30 bg-warning/10 px-4 py-2.5 text-sm text-foreground">
                                    You need a saved ICP before creating a campaign.{" "}
                                    <Link href="/icp-builder" className="underline font-semibold">Create one first</Link>.
                                </p>
                            ) : (
                                <select
                                    id="campaign-icp"
                                    aria-label="Ideal customer profile"
                                    required
                                    value={icpId}
                                    onChange={(e) => setIcpId(e.target.value)}
                                    className="w-full rounded-lg border border-input bg-background px-4 py-2.5 text-sm text-foreground outline-none transition focus:border-primary focus:ring-1 focus:ring-primary/30"
                                >
                                    <option value="">{loadingIcps ? "Loading ICPs..." : "Select a saved ICP"}</option>
                                    {icps.map((icp) => (
                                        <option key={icp.id} value={icp.id}>{icp.name}</option>
                                    ))}
                                </select>
                            )}
                            <NetjanaIcpHint matches={netjana} />
                        </div>

                        <div>
                            <label htmlFor="new-page-campaign-name" className="block text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">
                                Campaign Name <span className="text-destructive">*</span>
                            </label>
                            <input id="new-page-campaign-name" aria-label="Campaign Name"
                                type="text"
                                required
                                value={name}
                                onChange={(e) => setName(e.target.value)}
                                placeholder="e.g. Q3 B2B SaaS Founders - Email Sequence"
                                className="w-full rounded-lg border border-input bg-background px-4 py-2.5 text-sm text-foreground outline-none transition focus:border-primary focus:ring-1 focus:ring-primary/30"
                            />
                        </div>

                        <div>
                            <label htmlFor="new-page-description-objective-optional" className="block text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">
                                Description / Objective <span className="text-muted-foreground">(Optional)</span>
                            </label>
                            <textarea id="new-page-description-objective-optional" aria-label="Description / Objective"
                                rows={3}
                                value={description}
                                onChange={(e) => setDescription(e.target.value)}
                                placeholder="Target audience, value proposition summary, or key campaign goals..."
                                className="w-full rounded-lg border border-input bg-background px-4 py-2.5 text-sm text-foreground outline-none transition focus:border-primary focus:ring-1 focus:ring-primary/30"
                            />
                        </div>

                        <div>
                            <span className="block text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">
                                Strategy <span className="text-muted-foreground">(Optional)</span>
                            </span>
                            <StrategyPicker
                                value={strategies}
                                objective={objective}
                                brief={brief}
                                onBriefChange={setBrief}
                                icp={icps.find((i) => i.id === icpId) ? { name: icps.find((i) => i.id === icpId)!.name, criteria: icps.find((i) => i.id === icpId)!.criteria } : null}
                                onChange={(next, nextObjective) => {
                                    setStrategies(next);
                                    setObjective(nextObjective);
                                }}
                            />
                        </div>

                        <div>
                            <label htmlFor="new-page-draft-generation" className="block text-xs font-semibold uppercase tracking-wide text-muted-foreground mb-2">
                                Draft generation
                            </label>
                            <select id="new-page-draft-generation" aria-label="Draft generation"
                                value={draftGenerationMode}
                                onChange={(e) => setDraftGenerationMode(e.target.value as "REALTIME" | "BATCH")}
                                className="w-full rounded-lg border border-input bg-background px-4 py-2.5 text-sm text-foreground outline-none transition focus:border-primary focus:ring-1 focus:ring-primary/30"
                            >
                                <option value="REALTIME">Instant</option>
                                <option value="BATCH">Batch (cheaper, slower)</option>
                            </select>
                        </div>

                        <div className="rounded-lg border border-border p-4 space-y-3">
                            <label className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                                <input
                                    type="checkbox"
                                    checked={targetStageEnabled}
                                    onChange={(e) => setTargetStageEnabled(e.target.checked)}
                                    className="h-4 w-4"
                                />
                                Target leads stuck at a stage
                            </label>

                            {targetStageEnabled && (
                                <div className="space-y-3">
                                    <div>
                                        <label htmlFor="new-page-funnel-stage" className="block text-xs font-semibold text-muted-foreground mb-1">
                                            Funnel stage
                                        </label>
                                        <select id="new-page-funnel-stage" aria-label="Funnel stage"
                                            value={stage}
                                            onChange={(e) => setStage(e.target.value)}
                                            className="w-full rounded-lg border border-input bg-background px-4 py-2.5 text-sm text-foreground outline-none transition focus:border-primary focus:ring-1 focus:ring-primary/30"
                                        >
                                            {RECOVERABLE_STAGES.map((s) => (
                                                <option key={s} value={s}>
                                                    {s}
                                                </option>
                                            ))}
                                        </select>
                                    </div>
                                    <div>
                                        <label htmlFor="new-page-account-domain-optional" className="block text-xs font-semibold text-muted-foreground mb-1">
                                            Account domain <span className="text-muted-foreground">(optional)</span>
                                        </label>
                                        <input id="new-page-account-domain-optional" aria-label="Account domain"
                                            type="text"
                                            value={domain}
                                            onChange={(e) => setDomain(e.target.value)}
                                            placeholder="e.g. acme.example"
                                            className="w-full rounded-lg border border-input bg-background px-4 py-2.5 text-sm text-foreground outline-none transition focus:border-primary focus:ring-1 focus:ring-primary/30"
                                        />
                                    </div>
                                    <p className="text-xs text-muted-foreground">
                                        {matchingCount === null ? "Checking matching leads..." : `${matchingCount} leads match`}
                                    </p>
                                </div>
                            )}
                        </div>

                        <div className="flex items-center justify-end gap-3 pt-4 border-t border-border">
                            <Link href="/campaigns">
                                <Button type="button" variant="ghost" className="text-muted-foreground hover:text-foreground">
                                    Cancel
                                </Button>
                            </Link>
                            <Button data-write type="submit" disabled={submitting || icps.length === 0} className="bg-primary hover:bg-primary/90 text-primary-foreground font-semibold">
                                {submitting && <Loader2 className="w-4 h-4 mr-2 animate-spin" />}
                                Create Campaign
                            </Button>
                        </div>
                    </form>
            </div>
        </div>
    );
}
