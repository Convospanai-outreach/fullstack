"use client";

import { useDialogA11y } from "@/hooks/useDialogA11y";
import { useState, useEffect, useRef } from "react";
import Link from "next/link";
import useSWR from "swr";
import { toast } from "sonner";
import { LeadWorkflowRail } from "@/components/crm/LeadWorkflowRail";
import {
    WifiOff,
    Globe,
    Flame,
    Clock,
    TrendingUp,
    ShieldCheck,
    ShieldAlert,
    RefreshCw,
    Activity,
    Compass,
    Mail,
    Linkedin,
    MessageCircle,
    PhoneCall,
    Sparkles,
    Network,
    Megaphone,
    X
} from "lucide-react";
import { GlassCard } from "@/components/ui/GlassCard";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { SectionHeader } from "@/components/ui/SectionHeader";
import InstagramSourceLine, { type InstagramLeadSource } from "@/components/crm/InstagramSourceLine";
import { getBrowserApiBase } from "@/lib/api/browserBase";
import LeadCustomFieldsPanel from "./LeadCustomFieldsPanel";
import { WorkflowEngine } from "@/modules/workflow/workflowEngine";
import { formatProbability } from "@/lib/formatProbability";
import { IcpFitBreakdown, fitSummary } from "@/components/leads/IcpFitBreakdown";
import { NetjanaIntelCard } from "@/components/leads/NetjanaIntelCard";
import { StageBadge } from "@/components/leads/StageBadge";
import { fetcher } from "@/lib/fetcher";
import type { LeadFitView } from "@/lib/icpScoring";
import { LOST_NOTE_MAX, LOST_REASONS, lostReasonLabel } from "../../../../../packages/db/leadStage";

interface Lead {
    id: string;
    fullName: string;
    company: string;
    domain?: string | null;
    jobTitle: string;
    location: string;
    linkedIn: string;
    email?: string;
    status: string;
    channelStatuses?: Array<{ channel: string; status: string; lastActivityAt?: string | Date | null }>;
    campaign?: { name: string };
    isEnriched?: boolean;
    enrichedData?: any;
    instagramSource?: InstagramLeadSource | null;

    // CRM Intent Scoring
    icpFitScore?: number | null;
    /** Fit breakdown against the campaign's ICP, from GET /api/leads/[id]. */
    icpFitView?: LeadFitView | null;
    leadScore?: number;
    pipelineState?: string;
    value?: number | null;
    lastScoredAt?: string | Date;
    /** True when the edge node computed the intent score; false when the cloud did; unset when unknown. */
    scoredOnEdge?: boolean | null;

    // DPDP Consent
    consentObtained?: boolean;
    // Latest ConsentLedger state per channel (read-only), from GET /api/leads/[id].
    consentChannels?: Array<{ channel: "EMAIL" | "WHATSAPP" | "PHONE"; status: "GRANTED" | "REVOKED" | "NONE" }>;

    // Predictive Analytics
    clusterLabel?: string;
    churnRisk?: number;
    optimalSendHour?: number;

    // Pipeline Stage Dates
    pipelineStateChangedAt?: string | Date;
    hotAt?: string | Date;
    wonAt?: string | Date;
    lostAt?: string | Date;
    /** Missing while the API is older than this page. */
    lostReason?: string | null;
    lostNote?: string | null;
}

interface LeadDetailProps {
    lead: Lead;
}

type TimelineItem = {
    id: string;
    type: string;
    title: string;
    subject?: string;
    status?: string;
    campaignName?: string;
    createdAt: string | Date;
};

type WorkflowSummary = {
    id: string;
    name: string;
    isActive: boolean;
};

type LeadDataSourceItem = {
    id: string;
    field: string;
    source: string;
    value: string;
    confidence: string | null;
    capturedAt: string;
};

type ScoreDetails = {
    points?: number;
    factors: { name: string; contribution: number; explanation: string }[];
    /** Null when the lead got its stage before reasons were recorded. */
    stage: { changedAt: string; why: string } | null;
};

type JourneySuggestion = {
    id: string;
    severity: "high" | "medium" | "low";
    title: string;
    reason: string;
    recommendation: string;
    suggestedAction?: {
        channel: string;
        status: string;
    };
};

const API_BASE = getBrowserApiBase();

const CHANNEL_OPTIONS = [
    { value: "EMAIL", label: "Email", icon: Mail },
    { value: "LINKEDIN", label: "LinkedIn", icon: Linkedin },
    { value: "WHATSAPP", label: "WhatsApp", icon: MessageCircle },
    { value: "CALL", label: "Human Call", icon: PhoneCall },
];

const CHANNEL_STATUS_OPTIONS = [
    { value: "CAPTURED", label: "Captured" },
    { value: "DRAFTED", label: "Drafted" },
    { value: "CONTACTED", label: "Contacted" },
    { value: "REPLIED", label: "Replied" },
    { value: "FOLLOW_UP", label: "Follow-up" },
    { value: "CLOSED", label: "Closed" },
];

function channelBadgeLabel(channel: string, status: string) {
    if (channel === "EMAIL" && status === "CONTACTED") return "Email Sent";
    if (channel === "LINKEDIN" && status === "CAPTURED") return "LinkedIn Captured";
    if (channel === "LINKEDIN" && status === "DRAFTED") return "LinkedIn Drafted";
    if (channel === "LINKEDIN" && status === "CONTACTED") return "LinkedIn Contacted";
    if (status === "FOLLOW_UP") return "Follow-up Needed";
    return `${channel} ${status}`.replaceAll("_", " ");
}

export function LeadDetail({ lead: initialLead }: LeadDetailProps) {
    const [lead, setLead] = useState(initialLead);
    const [loading, setLoading] = useState(false);
    const [timeline, setTimeline] = useState<TimelineItem[]>([]);
    const [firstResponseSeconds, setFirstResponseSeconds] = useState<number | null>(null);
    const [journeyUpdate, setJourneyUpdate] = useState({
        channel: "EMAIL",
        status: "CONTACTED",
        outcome: "",
        dealValue: "",
        lostReason: "",
        lostNote: "",
        notes: "",
    });
    const dealValueRef = useRef<HTMLInputElement>(null);
    const [dealValueInvalid, setDealValueInvalid] = useState(false);
    const [journeySaving, setJourneySaving] = useState(false);
    const [suggestionsOpen, setSuggestionsOpen] = useState(false);
    const suggestionsDialogRef = useDialogA11y<HTMLDivElement>(suggestionsOpen, () => setSuggestionsOpen(false));
    const [suggestionsLoading, setSuggestionsLoading] = useState(false);
    const [suggestions, setSuggestions] = useState<JourneySuggestion[]>([]);
    const [workflowsOpen, setWorkflowsOpen] = useState(false);
    const workflowsDialogRef = useDialogA11y<HTMLDivElement>(workflowsOpen, () => setWorkflowsOpen(false));
    const [workflows, setWorkflows] = useState<WorkflowSummary[]>([]);
    const [workflowsLoading, setWorkflowsLoading] = useState(false);
    const [runningWorkflowId, setRunningWorkflowId] = useState<string | null>(null);
    const [dataSources, setDataSources] = useState<LeadDataSourceItem[]>([]);
    const { data: scoreAnswer, error: scoreError, mutate: refreshScore } = useSWR<{ data: ScoreDetails }>(`${API_BASE}/scoring/explain/${lead.id}`, fetcher);
    const score = scoreAnswer?.data;
    const points = score?.points ?? lead.leadScore ?? 0;

    const refreshTimeline = async () => {
        try {
            const res = await fetch(`/api/leads/${lead.id}/timeline`, { cache: "no-store" });
            const data = res.ok ? await res.json() : null;
            setTimeline(Array.isArray(data?.timeline) ? data.timeline : []);
            setFirstResponseSeconds(typeof data?.firstResponseSeconds === "number" ? data.firstResponseSeconds : null);
        } catch {
            setTimeline([]);
        }
    };

    const refreshDataSources = async () => {
        try {
            const res = await fetch(`${API_BASE}/leads/${lead.id}/data-sources`, { cache: "no-store" });
            const data = res.ok ? await res.json() : null;
            setDataSources(Array.isArray(data?.dataSources) ? data.dataSources : []);
        } catch {
            setDataSources([]);
        }
    };

    const refreshLead = async () => {
        const res = await fetch(`${API_BASE}/leads/${lead.id}`, { cache: "no-store" });
        const freshLead = await res.json();
        if (freshLead && !freshLead.error) {
            setLead(freshLead);
        }
    };

    const markingWon = journeyUpdate.status === "CLOSED" && journeyUpdate.outcome === "WON";
    const markingLost = journeyUpdate.status === "CLOSED" && ["LOST", "NOT_RELEVANT"].includes(journeyUpdate.outcome);
    // A lead marked both ways is won (docs/product/METRICS.md).
    const isWon = Boolean(lead.wonAt) || ["WON", "CLOSED_WON"].includes(lead.status) || lead.pipelineState === "CLOSED_WON";
    const isLost = !isWon && (["LOST", "CLOSED_LOST"].includes(lead.status) || lead.pipelineState === "CLOSED_LOST");
    const savedReason = isLost ? lostReasonLabel(lead.lostReason) : null;

    const handleJourneyUpdate = async () => {
        // Ask the input, not our state: the browser reports text it can't read as an empty value.
        if (markingWon && dealValueRef.current && !dealValueRef.current.validity.valid) {
            setDealValueInvalid(true);
            dealValueRef.current.focus();
            return;
        }
        setJourneySaving(true);
        try {
            const res = await fetch(`${API_BASE}/leads/${lead.id}/journey`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    channel: journeyUpdate.channel,
                    status: journeyUpdate.status,
                    outcome: journeyUpdate.outcome || undefined,
                    dealValue: markingWon && journeyUpdate.dealValue ? Number(journeyUpdate.dealValue) : undefined,
                    lostReason: (markingLost && journeyUpdate.lostReason) || undefined,
                    lostNote: markingLost && journeyUpdate.lostReason === "OTHER" ? journeyUpdate.lostNote : undefined,
                    notes: journeyUpdate.notes || undefined,
                }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data?.error || "Journey update failed");
            if (data?.lead) setLead(data.lead);
            setJourneyUpdate((prev) => ({ ...prev, notes: "", outcome: "", dealValue: "", lostReason: "", lostNote: "" }));
            await Promise.all([refreshLead(), refreshTimeline(), refreshScore()]);
        } catch (error) {
            console.error("Failed to update lead journey", error);
            toast.error(error instanceof Error ? error.message : "Failed to update lead journey");
        } finally {
            setJourneySaving(false);
        }
    };

    const loadSuggestions = async () => {
        setSuggestionsOpen(true);
        setSuggestionsLoading(true);
        try {
            const res = await fetch(`${API_BASE}/leads/${lead.id}/journey/suggestions`, { cache: "no-store" });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data?.error || "Unable to load suggestions");
            setSuggestions(Array.isArray(data?.suggestions) ? data.suggestions : []);
        } catch (error) {
            console.error("Failed to load journey suggestions", error);
            setSuggestions([]);
            toast.error(error instanceof Error ? error.message : "Unable to load suggestions");
        } finally {
            setSuggestionsLoading(false);
        }
    };

    const applySuggestionToForm = (suggestion: JourneySuggestion) => {
        if (!suggestion.suggestedAction) return;
        setJourneyUpdate((prev) => ({
            ...prev,
            channel: suggestion.suggestedAction?.channel || prev.channel,
            status: suggestion.suggestedAction?.status || prev.status,
            notes: prev.notes || suggestion.recommendation,
        }));
        setSuggestionsOpen(false);
    };

    const loadWorkflows = async () => {
        setWorkflowsOpen(true);
        setWorkflowsLoading(true);
        try {
            const res = await fetch(`${API_BASE}/workflows`, { cache: "no-store" });
            const data = await res.json().catch(() => []);
            setWorkflows(Array.isArray(data) ? data.filter((wf: WorkflowSummary) => wf.isActive) : []);
        } catch (error) {
            console.error("Failed to load workflows", error);
            setWorkflows([]);
        } finally {
            setWorkflowsLoading(false);
        }
    };

    const handleRunWorkflow = async (workflowId: string) => {
        setRunningWorkflowId(workflowId);
        try {
            const result = await WorkflowEngine.execute(workflowId, { leadId: lead.id });
            if (result?.status === "RUNNING") {
                toast.success("Workflow started for this lead.");
                setWorkflowsOpen(false);
            } else {
                toast.error(result?.error || "Failed to start workflow");
            }
        } catch (error) {
            console.error("Failed to run workflow", error);
            toast.error("Failed to run workflow");
        } finally {
            setRunningWorkflowId(null);
        }
    };

    const handleAction = async (action: string) => {
        setLoading(true);
        try {
            const res = await fetch(`${API_BASE}/leads/${lead.id}/action`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ action })
            });
            if (!res.ok) throw new Error((await res.json().catch(() => null))?.error || "The task could not be added.");
            toast.success("Task added. LinkedIn messages are sent by hand: find it under Tasks on the Pipeline page.", { duration: 10_000 });
        } catch (error) {
            console.error("Failed to add the LinkedIn task", error);
            toast.error(error instanceof Error ? error.message : "The task could not be added.");
        } finally {
            setLoading(false);
        }
    };

    const handleEnrich = async () => {
        setLoading(true);
        try {
            const res = await fetch(`${API_BASE}/leads/${lead.id}/enrich`, {
                method: "POST"
            });
            const data = await res.json();
            if (data.success) {
                // The endpoint only enqueues a job (no lead data in the response), so an immediate refetch would
                // still see the old lead. Refetch once the worker has had time to finish instead of overwriting.
                [5000, 15000].forEach((ms) => setTimeout(() => void refreshLead().catch(() => {}), ms));
            }
        } catch (error) {
            console.error("Failed to enrich lead", error);
        } finally {
            setLoading(false);
        }
    };

    const handleReScore = async () => {
        setLoading(true);
        try {
            const res = await fetch(`${API_BASE}/scoring/persist`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ leadId: lead.id })
            });
            if (!res.ok) throw new Error("Re-scoring failed");

            // Reload the lead details
            const leadRes = await fetch(`${API_BASE}/leads/${lead.id}`);
            const freshLead = await leadRes.json();
            if (freshLead && !freshLead.error) {
                setLead(freshLead);
                void refreshScore();
                toast.success("Lead re-scored");
            }
        } catch (error) {
            console.error("Failed to re-score lead", error);
            toast.error("Failed to re-score lead");
        } finally {
            setLoading(false);
        }
    };

    const handleToggleConsent = async () => {
        setLoading(true);
        try {
            const res = await fetch(`${API_BASE}/leads/${lead.id}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ consentObtained: !lead.consentObtained })
            });
            if (!res.ok) throw new Error("Failed to update consent");
            const freshLead = await res.json();
            // PATCH answers with the lead row only; the fit view comes with GET, and consent doesn't change it.
            setLead({ ...freshLead, instagramSource: lead.instagramSource, icpFitView: lead.icpFitView });
            toast.success("Consent updated");
        } catch (error) {
            console.error("Failed to toggle consent", error);
            toast.error("Failed to update consent");
        } finally {
            setLoading(false);
        }
    };

    const [isOffline, setIsOffline] = useState(false);

    useEffect(() => {
        setIsOffline(!navigator.onLine);

        const handleOnline = () => setIsOffline(false);
        const handleOffline = () => setIsOffline(true);

        window.addEventListener('online', handleOnline);
        window.addEventListener('offline', handleOffline);

        return () => {
            window.removeEventListener('online', handleOnline);
            window.removeEventListener('offline', handleOffline);
        };
    }, []);

    useEffect(() => {
        refreshTimeline().finally(() => undefined);
        refreshDataSources().finally(() => undefined);
    }, [lead.id]);

    return (
        <div className="space-y-6">
            {isOffline && (
                <div className="bg-warning/10 border border-warning/20 text-warning p-3 rounded-xl flex items-center gap-3 animate-in slide-in-from-top-2">
                    <WifiOff className="w-5 h-5 shrink-0" />
                    <p className="text-sm font-medium">
                        You are currently offline. Enrichment data may not load and actions will be queued.
                    </p>
                </div>
            )}
            <div className="flex flex-col md:flex-row justify-between items-start gap-4">
                <SectionHeader
                    title={lead.fullName || "Unnamed Lead"}
                    subtitle={`${lead.jobTitle || "Professional"} at ${lead.company || "Independent"}`}
                />
                <div className="flex flex-wrap gap-2">
                    {lead.icpFitScore != null && (
                        <Badge variant={lead.icpFitScore >= 70 ? "success" : lead.icpFitScore >= 40 ? "warning" : "outline"} title="How well this lead matches the campaign's ICP, over the parts that could be checked">
                            {lead.icpFitView ? fitSummary(lead.icpFitView).replace("Fit", "ICP fit") : `ICP fit ${lead.icpFitScore}%`}
                        </Badge>
                    )}
                    <Button
                        variant={lead.consentObtained ? "outline" : "destructive"}
                        className={`gap-1.5 font-bold ${lead.consentObtained ? 'bg-success/10 hover:bg-success/20 text-success border border-success/20' : 'bg-chart-4/10 hover:bg-chart-4/20 text-chart-4 border border-chart-4/20'}`}
                        data-write onClick={handleToggleConsent}
                        disabled={loading}
                    >
                        {lead.consentObtained ? <ShieldCheck className="w-4 h-4" /> : <ShieldAlert className="w-4 h-4" />}
                        {lead.consentObtained ? "Consent Granted" : "Consent Needed"}
                    </Button>
                    {lead.consentChannels?.map((c) => (
                        <Badge
                            key={c.channel}
                            variant={c.status === "GRANTED" ? "success" : c.status === "REVOKED" ? "warning" : "outline"}
                            title="Latest consent on record for this channel (read-only)"
                        >
                            {c.channel === "EMAIL" ? "Email" : c.channel === "WHATSAPP" ? "WhatsApp" : "Phone"}:{" "}
                            {c.status === "GRANTED" ? "consent on record" : c.status === "REVOKED" ? "withdrawn" : "none"}
                        </Badge>
                    ))}
                    <Button
                        variant="outline"
                        className="gap-1.5 hover:bg-foreground/5"
                        data-write onClick={handleReScore}
                        disabled={loading || isOffline}
                    >
                        <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
                        Re-Score Intent
                    </Button>
                    <Button
                        variant="outline"
                        className="gap-1.5 hover:bg-foreground/5"
                        onClick={loadSuggestions}
                        disabled={suggestionsLoading || loading || isOffline}
                    >
                        <Sparkles className={`w-4 h-4 ${suggestionsLoading ? "animate-pulse" : ""}`} />
                        Assistant Suggestions
                    </Button>
                    <Button
                        variant="outline"
                        className="gap-1.5 hover:bg-foreground/5"
                        data-write onClick={loadWorkflows}
                        disabled={workflowsLoading || loading || isOffline}
                    >
                        <Activity className={`w-4 h-4 ${workflowsLoading ? "animate-pulse" : ""}`} />
                        Run Workflow
                    </Button>
                    {lead.company && (
                        <Button variant="outline" className="gap-1.5 hover:bg-foreground/5" asChild>
                            <Link href={`/leads/org-chart?${lead.domain ? `domain=${encodeURIComponent(lead.domain)}` : `company=${encodeURIComponent(lead.company)}`}`}>
                                <Network className="w-4 h-4" />
                                View Org Chart
                            </Link>
                        </Button>
                    )}
                    {lead.pipelineState && ["COLD", "WARM", "HOT", "COORDINATING", "MEETING_CONFIRMED"].includes(lead.pipelineState) && (
                        <Button variant="outline" className="gap-1.5 hover:bg-foreground/5" asChild>
                            <Link href={`/campaigns/new?stage=${lead.pipelineState}${lead.domain ? `&domain=${encodeURIComponent(lead.domain)}` : ""}`}>
                                <Megaphone className="w-4 h-4" />
                                Start Recovery Campaign
                            </Link>
                        </Button>
                    )}
                    {lead.linkedIn && (
                        <Button variant="outline" onClick={() => window.open(lead.linkedIn, "_blank")}>
                            View LinkedIn
                        </Button>
                    )}
                    <Button data-write variant="outline" onClick={handleEnrich} disabled={loading || lead.isEnriched || isOffline}>
                        {lead.isEnriched ? "Enriched" : "Enrich Data"}
                    </Button>
                    <Button data-write variant="default" onClick={() => handleAction("CONNECT")} disabled={loading || isOffline || !lead.linkedIn}>
                        Add LinkedIn connect task
                    </Button>
                    <Button data-write variant="outline" onClick={() => handleAction("MESSAGE")} disabled={loading || isOffline || !lead.linkedIn}>
                        Add LinkedIn message task
                    </Button>
                </div>
            </div>

            <LeadWorkflowRail leadId={lead.id} />

            <InstagramSourceLine source={lead.instagramSource} />
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                {/* Left Columns - Details & Scoring */}
                <div className="lg:col-span-2 space-y-6">
                    {/* Profile details */}
                    <GlassCard className="space-y-4">
                        <h3 className="text-lg font-semibold text-foreground flex items-center gap-2">
                            <Globe className="w-5 h-5 text-primary" />
                            Profile Details
                        </h3>
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-sm">
                            <div>
                                <p className="text-foreground/60">Location</p>
                                <p className="text-foreground font-medium">{lead.location || "Unknown"}</p>
                            </div>
                            <div>
                                <p className="text-foreground/60">Email Address</p>
                                <p className="text-foreground font-medium">{lead.email || "—"}</p>
                            </div>
                            <div>
                                <p className="text-foreground/60">Outreach Status</p>
                                <Badge variant={lead.status === "enriched" ? "success" : "default"} className="mt-0.5">
                                    {lead.status}
                                </Badge>
                                {lead.channelStatuses?.length ? (
                                    <div className="mt-2 flex flex-wrap gap-1.5">
                                        {lead.channelStatuses.map((item) => (
                                            <span key={`${item.channel}-${item.status}`} className="rounded-full border border-foreground/10 bg-foreground/5 px-2 py-0.5 text-[10px] font-bold text-foreground/70">
                                                {channelBadgeLabel(item.channel, item.status)}
                                            </span>
                                        ))}
                                    </div>
                                ) : null}
                            </div>
                            <div>
                                <p className="text-foreground/60">Active Campaign</p>
                                <p className="text-foreground font-medium">{lead.campaign?.name || "None"}</p>
                            </div>
                        </div>
                    </GlassCard>

                    <GlassCard className="space-y-4">
                        <h3 className="text-lg font-semibold text-foreground flex items-center gap-2">
                            <Activity className="w-5 h-5 text-primary" />
                            Activity Timeline
                        </h3>
                        {firstResponseSeconds !== null ? (
                            <p className="text-sm text-foreground/60">First response: {firstResponseSeconds < 3600 ? `${Math.round(firstResponseSeconds / 60)} min` : `${(firstResponseSeconds / 3600).toFixed(1)} h`} after the lead came in</p>
                        ) : null}
                        {timeline.length === 0 ? (
                            <p className="text-sm text-muted-foreground">No email, LinkedIn, or campaign activity has been recorded for this lead yet.</p>
                        ) : (
                            <div className="space-y-3">
                                {timeline.slice(0, 12).map((item) => (
                                    <div key={item.id} className="rounded-xl border border-foreground/5 bg-foreground/[0.03] p-3">
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <p className="text-sm font-semibold text-foreground">{item.title}</p>
                                            <span className="text-xs text-muted-foreground">{new Date(item.createdAt).toLocaleString()}</span>
                                        </div>
                                        {item.subject && <p className="mt-1 text-sm text-foreground/70">{item.subject}</p>}
                                        <div className="mt-2 flex flex-wrap gap-2 text-xs text-muted-foreground">
                                            {item.campaignName && <span>Campaign: {item.campaignName}</span>}
                                            {item.status && <span>Status: {item.status}</span>}
                                        </div>
                                    </div>
                                ))}
                            </div>
                        )}
                    </GlassCard>

                    <GlassCard className="space-y-4">
                        <div>
                            <h3 className="text-lg font-semibold text-foreground flex items-center gap-2">
                                <PhoneCall className="w-5 h-5 text-success" />
                                Update Lead Journey
                            </h3>
                            <p className="mt-1 text-sm text-muted-foreground">
                                Log approved outreach progress across email, LinkedIn, WhatsApp, or a human caller.
                            </p>
                        </div>

                        <div className="grid gap-3 md:grid-cols-2">
                            <div>
                                <span className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-muted-foreground">Channel</span>
                                <div className="grid grid-cols-2 gap-2">
                                    {CHANNEL_OPTIONS.map((option) => {
                                        const Icon = option.icon;
                                        const active = journeyUpdate.channel === option.value;
                                        return (
                                            <button
                                                key={option.value}
                                                type="button"
                                                onClick={() => setJourneyUpdate((prev) => ({ ...prev, channel: option.value }))}
                                                className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-sm font-semibold transition ${
                                                    active
                                                        ? "border-primary/50 bg-primary/10 text-primary"
                                                        : "border-foreground/10 bg-foreground/[0.03] text-foreground/65 hover:bg-foreground/[0.06]"
                                                }`}
                                            >
                                                <Icon className="h-4 w-4" />
                                                {option.label}
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>

                            <div>
                                <label htmlFor="crm-leaddetail-progress" className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-muted-foreground">Progress</label>
                                <select id="crm-leaddetail-progress" aria-label="Progress"
                                    value={journeyUpdate.status}
                                    onChange={(event) => setJourneyUpdate((prev) => ({ ...prev, status: event.target.value }))}
                                    className="h-10 w-full rounded-lg border border-foreground/10 bg-background px-3 text-sm text-foreground outline-none transition focus:border-primary/50"
                                >
                                    {CHANNEL_STATUS_OPTIONS.map((option) => (
                                        <option key={option.value} value={option.value}>{option.label}</option>
                                    ))}
                                </select>
                            </div>
                        </div>

                        {journeyUpdate.status === "CLOSED" && (
                            <div>
                                <label htmlFor="crm-leaddetail-outcome" className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-muted-foreground">Outcome</label>
                                <select id="crm-leaddetail-outcome" aria-label="Outcome"
                                    value={journeyUpdate.outcome}
                                    onChange={(event) => {
                                        setDealValueInvalid(false);
                                        setJourneyUpdate((prev) => ({ ...prev, outcome: event.target.value }));
                                    }}
                                    className="h-10 w-full rounded-lg border border-foreground/10 bg-background px-3 text-sm text-foreground outline-none transition focus:border-primary/50"
                                >
                                    <option value="">No outcome yet</option>
                                    <option value="WON">Converted / won</option>
                                    <option value="LOST">Lost</option>
                                    <option value="NOT_RELEVANT">Not relevant</option>
                                </select>
                            </div>
                        )}

                        {markingWon && (
                            <div>
                                <label htmlFor="journey-deal-value" className="mb-1.5 block text-xs font-semibold tracking-wide text-muted-foreground">Deal value (USD)</label>
                                <input
                                    id="journey-deal-value"
                                    ref={dealValueRef}
                                    aria-describedby="journey-deal-value-hint"
                                    aria-invalid={dealValueInvalid}
                                    type="number"
                                    min="0"
                                    step="any"
                                    value={journeyUpdate.dealValue}
                                    onChange={(event) => {
                                        setDealValueInvalid(false);
                                        setJourneyUpdate((prev) => ({ ...prev, dealValue: event.target.value }));
                                    }}
                                    placeholder={lead.value ? `Currently ${lead.value}` : "e.g. 12000"}
                                    className="h-10 w-full rounded-lg border border-foreground/10 bg-background px-3 text-sm text-foreground transition focus:border-primary/50 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring aria-invalid:border-destructive"
                                />
                                <p id="journey-deal-value-hint" role={dealValueInvalid ? "alert" : undefined} className={`mt-1.5 text-xs ${dealValueInvalid ? "text-destructive" : "text-muted-foreground"}`}>
                                    {dealValueInvalid ? "Enter a number that is 0 or more, or leave it blank." : "Optional. Counts towards revenue in your reports."}
                                </p>
                            </div>
                        )}

                        {markingLost && (
                            <div>
                                <label htmlFor="journey-lost-reason" className="mb-1.5 block text-xs font-medium text-muted-foreground">Why was it lost?</label>
                                <select
                                    id="journey-lost-reason"
                                    aria-describedby="journey-lost-reason-hint"
                                    value={journeyUpdate.lostReason}
                                    onChange={(event) => setJourneyUpdate((prev) => ({
                                        ...prev,
                                        lostReason: event.target.value,
                                        lostNote: event.target.value === "OTHER" && lead.lostReason === "OTHER" ? lead.lostNote ?? "" : "",
                                    }))}
                                    className="h-10 w-full rounded-lg border border-foreground/10 bg-background px-3 text-sm text-foreground transition focus:border-primary/50 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                                >
                                    <option value="">Not given</option>
                                    {LOST_REASONS.map(({ code, label }) => <option key={code} value={code}>{label}</option>)}
                                </select>
                                <p id="journey-lost-reason-hint" className="mt-1.5 text-xs text-muted-foreground">
                                    {savedReason ? `Saved now: ${savedReason}. Leave this on "Not given" to keep it.` : "Optional. Helps your team see why deals are lost."}
                                </p>
                            </div>
                        )}

                        {markingLost && journeyUpdate.lostReason === "OTHER" && (
                            <div>
                                <label htmlFor="journey-lost-note" className="mb-1.5 block text-xs font-medium text-muted-foreground">The reason, in a few words</label>
                                <input
                                    id="journey-lost-note"
                                    aria-describedby="journey-lost-note-hint"
                                    type="text"
                                    maxLength={LOST_NOTE_MAX}
                                    value={journeyUpdate.lostNote}
                                    onChange={(event) => setJourneyUpdate((prev) => ({ ...prev, lostNote: event.target.value }))}
                                    className="h-10 w-full rounded-lg border border-foreground/10 bg-background px-3 text-sm text-foreground transition focus:border-primary/50 focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-ring"
                                />
                                <p id="journey-lost-note-hint" className="mt-1.5 text-xs text-muted-foreground">Optional. Up to {LOST_NOTE_MAX} characters.</p>
                            </div>
                        )}

                        <div>
                            <label htmlFor="crm-leaddetail-notes" className="mb-1.5 block text-xs font-semibold uppercase tracking-wide text-muted-foreground">Notes</label>
                            <textarea id="crm-leaddetail-notes" aria-label="Notes"
                                value={journeyUpdate.notes}
                                onChange={(event) => setJourneyUpdate((prev) => ({ ...prev, notes: event.target.value }))}
                                rows={3}
                                className="w-full resize-none rounded-lg border border-foreground/10 bg-background px-3 py-2 text-sm text-foreground outline-none transition placeholder:text-muted-foreground focus:border-primary/50"
                                placeholder="Add caller notes, reply context, follow-up timing, or manual send confirmation."
                            />
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-foreground/10 pt-3">
                            <p className="text-xs text-muted-foreground">
                                Updates appear in the timeline and refresh the lead funnel state.
                            </p>
                            <Button
                                variant="default"
                                data-write onClick={handleJourneyUpdate}
                                disabled={journeySaving || loading || isOffline}
                                className="gap-2"
                            >
                                <Activity className={`h-4 w-4 ${journeySaving ? "animate-pulse" : ""}`} />
                                {journeySaving ? "Updating..." : "Update Journey"}
                            </Button>
                        </div>
                    </GlassCard>

                    {/* Premium Intent Scoring Breakdown */}
                    <GlassCard className="space-y-6">
                        <div className="flex justify-between items-center">
                            <h3 className="text-lg font-semibold text-foreground flex items-center gap-2">
                                <Flame className="w-5 h-5 text-warning" />
                                Stage and score
                            </h3>
                            {typeof lead.scoredOnEdge === "boolean" && (
                                <Badge className={lead.scoredOnEdge ? "bg-primary/30 text-primary border border-primary/20 text-[10px]" : "bg-foreground/10 text-foreground border border-foreground/10 text-[10px]"}>
                                    {lead.scoredOnEdge ? "Scored on-device" : "Cloud estimate"}
                                </Badge>
                            )}
                            {lead.lastScoredAt && (
                                <span className="text-xs text-muted-foreground">
                                    Last scored: {new Date(lead.lastScoredAt).toLocaleDateString()} at {new Date(lead.lastScoredAt).toLocaleTimeString()}
                                </span>
                            )}
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 items-center">
                            {/* Intent Score Indicator Gauge */}
                            <div className="flex flex-col items-center justify-center p-4 bg-foreground/5 rounded-2xl border border-foreground/5 relative">
                                <span className="text-[10px] uppercase font-bold text-muted-foreground tracking-wider mb-2">Score</span>
                                <div className="relative w-28 h-28 flex items-center justify-center">
                                    <svg className="w-full h-full transform -rotate-90" viewBox="0 0 100 100">
                                        <circle cx="50" cy="50" r="40" className="stroke-foreground/10" strokeWidth="8" fill="transparent" />
                                        <circle
                                            cx="50"
                                            cy="50"
                                            r="40"
                                            className="transition-all duration-1000 motion-reduce:transition-none stroke-primary"
                                            strokeWidth="8"
                                            fill="transparent"
                                            strokeDasharray="251.2"
                                            strokeDashoffset={251.2 - (251.2 * points) / 100}
                                            strokeLinecap="round"
                                        />
                                    </svg>
                                    <div className="absolute inset-0 flex flex-col items-center justify-center">
                                        <span className="text-2xl font-bold text-foreground font-mono">{points}</span>
                                        <span className="text-[10px] text-muted-foreground">of 100 points</span>
                                    </div>
                                </div>
                                <div className="mt-2"><StageBadge stage={lead.pipelineState} /></div>
                            </div>

                            {/* What the score is made of */}
                            <div className="md:col-span-2 space-y-4">
                                {scoreError ? (
                                    <div role="alert" className="flex flex-wrap items-center gap-3 text-sm text-destructive">
                                        The score details did not load.
                                        <Button variant="outline" size="sm" onClick={() => refreshScore()}>Try again</Button>
                                    </div>
                                ) : !score ? (
                                    <p role="status" className="text-sm text-muted-foreground">Loading the score details…</p>
                                ) : (
                                    <>
                                        {score.stage && (
                                            <p className="text-sm text-foreground">
                                                <strong>Why this stage:</strong> {score.stage.why} ({new Date(score.stage.changedAt).toLocaleDateString()})
                                            </p>
                                        )}
                                        {score.factors.length === 0 && <p className="text-sm text-muted-foreground">No points yet.</p>}
                                        {score.factors.map((factor) => (
                                            <div key={factor.name}>
                                                <div className="flex justify-between text-xs text-foreground/60 mb-1">
                                                    <span>{factor.name}</span>
                                                    <span className="font-semibold text-foreground">{Math.round(factor.contribution * 100)} points</span>
                                                </div>
                                                <div className="w-full bg-foreground/10 rounded-full h-1.5">
                                                    <div className="bg-primary/80 h-1.5 rounded-full" style={{ width: `${Math.round(factor.contribution * 100)}%` }} />
                                                </div>
                                                <p className="mt-1 text-xs text-muted-foreground">{factor.explanation}</p>
                                            </div>
                                        ))}
                                    </>
                                )}
                            </div>
                        </div>
                    </GlassCard>

                    {lead.icpFitView ? <IcpFitBreakdown view={lead.icpFitView} /> : null}

                    <NetjanaIntelCard lead={lead} />

                    {/* Enrichment - one section per source that actually wrote to enrichedData */}
                    {(() => {
                        const e = lead.enrichedData || {};
                        const li = e.linkedInProfile, hunter = e.hunter, nj = e.netjana, ext = e.extensionCapture, crystal = e.crystalKnows?.guidance;
                        const personality = crystal?.prompt || crystal?.discType;
                        if (!li && !hunter && !nj && !ext && !personality) return null;
                        return (
                            <GlassCard className="space-y-6 border-primary/30">
                                <h3 className="text-lg font-semibold gradient-text">Enrichment</h3>

                                {nj && (
                                    <div className="space-y-3 text-sm">
                                        <div className="flex flex-wrap items-center gap-2">
                                            <p className="font-semibold text-foreground">Buying signal (Netjana)</p>
                                            {nj.buyingStage && <Badge variant="info">{String(nj.buyingStage).replace(/_/g, " ")}</Badge>}
                                            {typeof nj.signalStrength === "number" && <Badge variant="warning">Signal {nj.signalStrength}/100</Badge>}
                                            {nj.verityTier && <Badge variant="outline">{String(nj.verityTier).replace(/_/g, " ")}</Badge>}
                                            {nj.matchConfidence && <Badge variant="outline">Match {String(nj.matchConfidence).toLowerCase()}</Badge>}
                                        </div>
                                        {nj.whyNow && <p><span className="text-foreground/60">Why now: </span><span className="text-foreground/80">{nj.whyNow}</span></p>}
                                        {nj.whatTheyNeed && <p><span className="text-foreground/60">What they need: </span><span className="text-foreground/80">{nj.whatTheyNeed}</span></p>}
                                        {nj.recommendedAction && <p><span className="text-foreground/60">Recommended action: </span><span className="text-foreground/80">{nj.recommendedAction}</span></p>}
                                        {nj.automation?.status && (
                                            <p className="text-foreground/70">
                                                {nj.automation.status === "queued"
                                                    ? "Follow-up queued automatically"
                                                    : "Needs your review before any automated follow-up"}
                                                {nj.automation.reason ? ` - ${nj.automation.reason}` : ""}
                                            </p>
                                        )}
                                    </div>
                                )}

                                {personality && (
                                    <div className="space-y-3 text-sm">
                                        <div className="flex items-center gap-2">
                                            <p className="font-semibold text-foreground">Personality (DISC)</p>
                                            {crystal.discType && <Badge variant="success">{crystal.discType}</Badge>}
                                        </div>
                                        {crystal.archetype && <p><span className="text-foreground/60">Archetype: </span><span className="text-foreground font-medium">{crystal.archetype}</span></p>}
                                        {crystal.prompt && (
                                            <div>
                                                <p className="text-foreground/60 mb-1">How to communicate</p>
                                                <p className="text-foreground/80 whitespace-pre-line">{crystal.prompt}</p>
                                            </div>
                                        )}
                                    </div>
                                )}

                                {ext && (
                                    <div className="space-y-3 text-sm">
                                        <p className="font-semibold text-foreground">LinkedIn capture</p>
                                        <div className="flex flex-wrap gap-2">
                                            {ext.leadType && <Badge variant="outline">{ext.leadType}</Badge>}
                                            {ext.qualification?.status && <Badge variant="info">{ext.qualification.status}</Badge>}
                                            {ext.qualification?.fitScore != null && <Badge variant="outline">Fit {ext.qualification.fitScore}/5</Badge>}
                                            {ext.qualification?.need && ext.qualification.need !== "Unknown" && <Badge variant="outline">Need: {ext.qualification.need}</Badge>}
                                            {ext.qualification?.timing && ext.qualification.timing !== "Unknown" && <Badge variant="outline">Timing: {ext.qualification.timing}</Badge>}
                                        </div>
                                        {ext.outreachAngle && <p><span className="text-foreground/60">Outreach angle: </span><span className="text-foreground/80">{ext.outreachAngle}</span></p>}
                                        {ext.messageDraft && (
                                            <div>
                                                <p className="text-foreground/60 mb-1">Drafted message</p>
                                                <p className="text-foreground/80 whitespace-pre-line">{ext.messageDraft}</p>
                                            </div>
                                        )}
                                    </div>
                                )}

                                {hunter && (
                                    <div className="space-y-3 text-sm">
                                        <div className="flex items-center gap-2">
                                            <p className="font-semibold text-foreground">Email finder (Hunter)</p>
                                            {typeof hunter.score === "number" && <Badge variant={hunter.score >= 80 ? "success" : "warning"}>Email confidence {hunter.score}%</Badge>}
                                        </div>
                                        {(hunter.position || hunter.company) && (
                                            <p className="text-foreground/80">{[hunter.position, hunter.company].filter(Boolean).join(" at ")}</p>
                                        )}
                                        {Array.isArray(hunter.sources) && hunter.sources.length > 0 && (
                                            <div>
                                                <p className="text-foreground/60 mb-1">Found on</p>
                                                <ul className="space-y-1">
                                                    {hunter.sources.slice(0, 5).map((src: string) => (
                                                        <li key={src} className="text-xs text-foreground/70 break-all">{src}</li>
                                                    ))}
                                                </ul>
                                            </div>
                                        )}
                                    </div>
                                )}

                                {li && (
                                    <div className="space-y-3 text-sm">
                                        <p className="font-semibold text-foreground">LinkedIn profile</p>
                                        {li.headline && <p className="text-foreground/80">{li.headline}</p>}
                                        {li.about && <p className="text-foreground/70 whitespace-pre-line line-clamp-6">{li.about}</p>}
                                        {Array.isArray(li.experience) && li.experience.length > 0 && (
                                            <ul className="space-y-1">
                                                {li.experience.slice(0, 3).map((x: any, i: number) => (
                                                    <li key={i} className="text-foreground/80">{[x.title, x.company].filter(Boolean).join(" at ")}</li>
                                                ))}
                                            </ul>
                                        )}
                                        {Array.isArray(li.skills) && li.skills.length > 0 && (
                                            <div className="flex flex-wrap gap-1">
                                                {li.skills.slice(0, 12).map((skill: string) => (
                                                    <span key={skill} className="px-2 py-0.5 bg-foreground/10 rounded text-xs text-foreground/80">{skill}</span>
                                                ))}
                                            </div>
                                        )}
                                    </div>
                                )}
                            </GlassCard>
                        );
                    })()}

                    {/* Custom properties - team-defined values for this lead (renders nothing when none are defined) */}
                    <LeadCustomFieldsPanel leadId={lead.id} customFields={(lead as { customFields?: Record<string, unknown> | null }).customFields} />

                    {/* Data Sources - per-field provenance (which source supplied which value, and when) */}
                    {dataSources.length > 0 && (
                        <GlassCard className="space-y-4">
                            <h3 className="text-lg font-semibold gradient-text">Data Sources</h3>
                            <div className="overflow-x-auto rounded-xl border border-foreground/5">
                                <table className="w-full text-sm text-left">
                                    <thead className="text-xs uppercase bg-foreground/5 text-muted-foreground">
                                        <tr>
                                            <th className="px-4 py-3">Field</th>
                                            <th className="px-4 py-3">Source</th>
                                            <th className="px-4 py-3">Value</th>
                                            <th className="px-4 py-3">Confidence</th>
                                            <th className="px-4 py-3">Captured</th>
                                        </tr>
                                    </thead>
                                    <tbody>
                                        {dataSources.map((row) => (
                                            <tr key={row.id} className="border-t border-foreground/5">
                                                <td className="px-4 py-2 text-foreground/80">{row.field}</td>
                                                <td className="px-4 py-2">
                                                    <Badge variant="outline">{row.source}</Badge>
                                                </td>
                                                <td className="px-4 py-2 text-foreground/80 max-w-xs truncate" title={row.value}>{row.value}</td>
                                                <td className="px-4 py-2 text-foreground/60">{row.confidence || "-"}</td>
                                                <td className="px-4 py-2 text-muted-foreground text-xs">{new Date(row.capturedAt).toLocaleString()}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </GlassCard>
                    )}
                </div>

                {/* Right Column - Pipeline State Journey & Predictive Analytics */}
                <div className="space-y-6">
                    {/* Predictive AI Analytics */}
                    <GlassCard className="space-y-4">
                        <h3 className="text-lg font-semibold text-foreground flex items-center gap-2">
                            <Compass className="w-5 h-5 text-primary" />
                            Predictive AI Insights
                        </h3>
                        <div className="space-y-3.5 text-sm">
                            <div className="flex justify-between items-center p-2.5 bg-foreground/5 rounded-xl border border-foreground/5">
                                <div className="flex items-center gap-2">
                                    <Activity className="w-4 h-4 text-primary" />
                                    <span className="text-foreground/80">Cluster Group</span>
                                </div>
                                <Badge className="bg-primary/30 text-primary border border-primary/20 font-bold uppercase text-[10px]">
                                    {lead.clusterLabel || "HIGH_VALUE"}
                                </Badge>
                            </div>
                            <div className="flex justify-between items-center p-2.5 bg-foreground/5 rounded-xl border border-foreground/5">
                                <div className="flex items-center gap-2">
                                    <TrendingUp className="w-4 h-4 text-chart-4" />
                                    <span className="text-foreground/80">Churn Risk Probability</span>
                                </div>
                                {(() => {
                                    const enough = timeline.length >= 3 && typeof lead.churnRisk === "number";
                                    return (
                                        <span
                                            className={`font-mono font-bold ${!enough ? 'text-muted-foreground' : (lead.churnRisk as number) > 0.5 ? 'text-destructive' : 'text-success'}`}
                                            title={enough ? undefined : "Insufficient data"}
                                        >
                                            {enough ? formatProbability(lead.churnRisk) : "—"}
                                        </span>
                                    );
                                })()}
                            </div>
                            <div className="flex justify-between items-center p-2.5 bg-foreground/5 rounded-xl border border-foreground/5">
                                <div className="flex items-center gap-2">
                                    <Clock className="w-4 h-4 text-warning" />
                                    <span className="text-foreground/80">Optimal Reach Hour</span>
                                </div>
                                <span className="font-semibold text-foreground font-mono">
                                    {lead.optimalSendHour !== undefined && lead.optimalSendHour !== null
                                        ? `${lead.optimalSendHour > 12 ? lead.optimalSendHour - 12 : lead.optimalSendHour}:00 ${lead.optimalSendHour >= 12 ? 'PM' : 'AM'}`
                                        : 'Not enough data yet'
                                    }
                                </span>
                            </div>
                        </div>
                    </GlassCard>

                    {/* Pipeline Stage Journey Timeline */}
                    <GlassCard className="space-y-6">
                        <h3 className="text-lg font-semibold text-foreground flex items-center gap-2">
                            <Activity className="w-5 h-5 text-primary" />
                            Pipeline State Journey
                        </h3>

                        <div className="relative pl-6 border-l border-foreground/10 space-y-6 text-sm">
                            {/* Stage: COLD */}
                            <div className="relative">
                                <div className="absolute -left-[31px] top-0.5 w-4 h-4 rounded-full border-2 border-primary bg-primary flex items-center justify-center shadow-lg shadow-primary/20" />
                                <div className="space-y-0.5">
                                    <p className="font-bold text-foreground">Cold Lead Initialized</p>
                                    <p className="text-xs text-muted-foreground">
                                        Imported {new Date(lead.pipelineStateChangedAt || lead.lastScoredAt || Date.now()).toLocaleDateString()}
                                    </p>
                                </div>
                            </div>

                            {/* Stage: WARM */}
                            <div className="relative">
                                <div className={`absolute -left-[31px] top-0.5 w-4 h-4 rounded-full border-2 transition-all ${
                                    lead.pipelineState === "WARM" || lead.pipelineState === "HOT" || lead.pipelineState === "COORDINATING" || lead.pipelineState === "MEETING_CONFIRMED" || lead.pipelineState === "COMPLETED"
                                        ? 'border-warning/30 bg-warning shadow-lg shadow-warning/20'
                                        : 'border-foreground/20 bg-background'
                                }`} />
                                <div className="space-y-0.5">
                                    <p className={`font-bold ${
                                        lead.pipelineState === "WARM" || lead.pipelineState === "HOT" || lead.pipelineState === "COORDINATING" || lead.pipelineState === "MEETING_CONFIRMED" || lead.pipelineState === "COMPLETED"
                                            ? 'text-foreground' : 'text-muted-foreground'
                                    }`}>Warm Nurture Promoted</p>
                                    <p className="text-xs text-muted-foreground">
                                        {lead.pipelineState === "WARM" || lead.pipelineState === "HOT" || lead.pipelineState === "COORDINATING" || lead.pipelineState === "MEETING_CONFIRMED" || lead.pipelineState === "COMPLETED"
                                            ? 'Reached'
                                            : 'Not reached yet'
                                        }
                                    </p>
                                </div>
                            </div>

                            {/* Stage: HOT */}
                            <div className="relative">
                                <div className={`absolute -left-[31px] top-0.5 w-4 h-4 rounded-full border-2 transition-all ${
                                    lead.pipelineState === "HOT" || lead.pipelineState === "COORDINATING" || lead.pipelineState === "MEETING_CONFIRMED" || lead.pipelineState === "COMPLETED"
                                        ? 'border-destructive/30 bg-destructive shadow-lg shadow-destructive/20 animate-pulse'
                                        : 'border-foreground/20 bg-background'
                                }`} />
                                <div className="space-y-0.5">
                                    <p className={`font-bold ${
                                        lead.pipelineState === "HOT" || lead.pipelineState === "COORDINATING" || lead.pipelineState === "MEETING_CONFIRMED" || lead.pipelineState === "COMPLETED"
                                            ? 'text-foreground' : 'text-muted-foreground'
                                    }`}>Hot Handover Triggered</p>
                                    <p className="text-xs text-muted-foreground">
                                        {lead.hotAt
                                            ? `Reached on ${new Date(lead.hotAt).toLocaleDateString()}`
                                            : 'Not reached yet'
                                        }
                                    </p>
                                </div>
                            </div>

                            {/* Stage: COORDINATING */}
                            <div className="relative">
                                <div className={`absolute -left-[31px] top-0.5 w-4 h-4 rounded-full border-2 transition-all ${
                                    lead.pipelineState === "COORDINATING" || lead.pipelineState === "MEETING_CONFIRMED" || lead.pipelineState === "COMPLETED"
                                        ? 'border-primary/30 bg-primary shadow-lg shadow-primary/20'
                                        : 'border-foreground/20 bg-background'
                                }`} />
                                <div className="space-y-0.5">
                                    <p className={`font-bold ${
                                        lead.pipelineState === "COORDINATING" || lead.pipelineState === "MEETING_CONFIRMED" || lead.pipelineState === "COMPLETED"
                                            ? 'text-foreground' : 'text-muted-foreground'
                                    }`}>Human Call claimed</p>
                                    <p className="text-xs text-muted-foreground">
                                        {lead.pipelineState === "COORDINATING" || lead.pipelineState === "MEETING_CONFIRMED" || lead.pipelineState === "COMPLETED"
                                            ? 'Active in coordination queue'
                                            : 'Awaiting human caller claim'
                                        }
                                    </p>
                                </div>
                            </div>

                            {/* Stage: MEETING_CONFIRMED */}
                            <div className="relative">
                                <div className={`absolute -left-[31px] top-0.5 w-4 h-4 rounded-full border-2 transition-all ${
                                    lead.pipelineState === "MEETING_CONFIRMED" || lead.pipelineState === "COMPLETED"
                                        ? 'border-success/30 bg-success shadow-lg shadow-success/20'
                                        : 'border-foreground/20 bg-background'
                                }`} />
                                <div className="space-y-0.5">
                                    <p className={`font-bold ${
                                        lead.pipelineState === "MEETING_CONFIRMED" || lead.pipelineState === "COMPLETED"
                                            ? 'text-foreground' : 'text-muted-foreground'
                                    }`}>Meeting Scheduled</p>
                                    <p className="text-xs text-muted-foreground">
                                        {lead.pipelineState === "MEETING_CONFIRMED" || lead.pipelineState === "COMPLETED"
                                            ? 'Calendar confirmed'
                                            : 'Requires caller call success'
                                        }
                                    </p>
                                </div>
                            </div>

                            {/* Stage: COMPLETED */}
                            <div className="relative">
                                <div className={`absolute -left-[31px] top-0.5 w-4 h-4 rounded-full border-2 transition-all ${
                                    lead.pipelineState === "COMPLETED"
                                        ? 'border-success/30 bg-success shadow-lg shadow-success/20'
                                        : 'border-foreground/20 bg-background'
                                }`} />
                                <div className="space-y-0.5">
                                    <p className={`font-bold ${lead.pipelineState === "COMPLETED" ? 'text-foreground' : 'text-muted-foreground'}`}>Closed / Completed</p>
                                    <p className="text-xs text-muted-foreground">
                                        {lead.wonAt
                                            ? `Won on ${new Date(lead.wonAt).toLocaleDateString()}`
                                            : lead.lostAt
                                            ? `Lost on ${new Date(lead.lostAt).toLocaleDateString()}`
                                            : 'Outcome summary'
                                        }
                                    </p>
                                    {savedReason && (
                                        <p className="text-xs text-muted-foreground break-words">Reason: {savedReason}{lead.lostNote && ` (${lead.lostNote})`}</p>
                                    )}
                                </div>
                            </div>
                        </div>
                    </GlassCard>
                </div>
            </div>

            {workflowsOpen && (
                <div className="fixed inset-0 z-50 flex items-end justify-center bg-foreground/45 px-4 py-5 backdrop-blur-sm sm:items-center">
                    <div ref={workflowsDialogRef} role="dialog" aria-modal="true" aria-labelledby="lead-workflows-title" className="w-full max-w-lg rounded-2xl border border-foreground/10 bg-background shadow-2xl shadow-foreground/40">
                        <div className="flex items-start justify-between gap-4 border-b border-foreground/10 p-5">
                            <div>
                                <h3 id="lead-workflows-title" className="flex items-center gap-2 text-lg font-semibold text-foreground">
                                    <Activity className="h-5 w-5 text-primary" />
                                    Run Workflow on This Lead
                                </h3>
                                <p className="mt-1 text-sm text-muted-foreground">
                                    Pick an active workflow to start for {lead.fullName || "this lead"}.
                                </p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setWorkflowsOpen(false)}
                                className="rounded-lg border border-foreground/10 p-2 text-foreground/60 transition hover:bg-foreground/5 hover:text-foreground"
                                aria-label="Close workflow picker"
                            >
                                <X className="h-4 w-4" />
                            </button>
                        </div>

                        <div className="max-h-[60vh] space-y-2 overflow-y-auto p-5">
                            {workflowsLoading ? (
                                <div className="rounded-xl border border-foreground/10 bg-foreground/[0.03] p-4 text-sm text-foreground/60">
                                    Loading workflows...
                                </div>
                            ) : workflows.length === 0 ? (
                                <div className="rounded-xl border border-foreground/10 bg-foreground/[0.03] p-4 text-sm text-foreground/60">
                                    No active workflows found. Activate one from the Workflows page first.
                                </div>
                            ) : (
                                workflows.map((workflow) => (
                                    <div key={workflow.id} className="flex items-center justify-between gap-3 rounded-xl border border-foreground/10 bg-foreground/[0.03] p-3">
                                        <span className="text-sm font-medium text-foreground">{workflow.name}</span>
                                        <Button
                                            type="button"
                                            variant="default"
                                            className="h-8 text-xs"
                                            onClick={() => handleRunWorkflow(workflow.id)}
                                            disabled={runningWorkflowId === workflow.id}
                                        >
                                            {runningWorkflowId === workflow.id ? "Starting..." : "Run"}
                                        </Button>
                                    </div>
                                ))
                            )}
                        </div>
                    </div>
                </div>
            )}

            {suggestionsOpen && (
                <div className="fixed inset-0 z-50 flex items-end justify-center bg-foreground/45 px-4 py-5 backdrop-blur-sm sm:items-center">
                    <div ref={suggestionsDialogRef} role="dialog" aria-modal="true" aria-labelledby="lead-suggestions-title" className="w-full max-w-2xl rounded-2xl border border-foreground/10 bg-background shadow-2xl shadow-foreground/40">
                        <div className="flex items-start justify-between gap-4 border-b border-foreground/10 p-5">
                            <div>
                                <h3 id="lead-suggestions-title" className="flex items-center gap-2 text-lg font-semibold text-foreground">
                                    <Sparkles className="h-5 w-5 text-primary" />
                                    Lead Journey Suggestions
                                </h3>
                                <p className="mt-1 text-sm text-muted-foreground">
                                    Advisory analysis only. Nothing changes unless you update the journey.
                                </p>
                            </div>
                            <button
                                type="button"
                                onClick={() => setSuggestionsOpen(false)}
                                className="rounded-lg border border-foreground/10 p-2 text-foreground/60 transition hover:bg-foreground/5 hover:text-foreground"
                                aria-label="Close suggestions"
                            >
                                <X className="h-4 w-4" />
                            </button>
                        </div>

                        <div className="max-h-[70vh] space-y-3 overflow-y-auto p-5">
                            {suggestionsLoading ? (
                                <div className="rounded-xl border border-foreground/10 bg-foreground/[0.03] p-4 text-sm text-foreground/60">
                                    Analyzing stalled channels and stage-change gaps...
                                </div>
                            ) : suggestions.length === 0 ? (
                                <div className="rounded-xl border border-success/20 bg-success/10 p-4 text-sm text-success">
                                    No common journey issues detected right now.
                                </div>
                            ) : (
                                suggestions.map((suggestion) => (
                                    <div key={suggestion.id} className="rounded-xl border border-foreground/10 bg-foreground/[0.03] p-4">
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                            <h4 className="font-semibold text-foreground">{suggestion.title}</h4>
                                            <span className={`rounded-full px-2 py-0.5 text-[10px] font-bold uppercase tracking-wide ${
                                                suggestion.severity === "high"
                                                    ? "bg-chart-4/15 text-chart-4"
                                                    : suggestion.severity === "medium"
                                                        ? "bg-warning/15 text-warning"
                                                        : "bg-primary/15 text-primary"
                                            }`}>
                                                {suggestion.severity}
                                            </span>
                                        </div>
                                        <p className="mt-2 text-sm text-foreground/65">{suggestion.reason}</p>
                                        <p className="mt-2 text-sm text-foreground/85">{suggestion.recommendation}</p>
                                        {suggestion.suggestedAction && (
                                            <div className="mt-3 flex flex-wrap items-center justify-between gap-3 border-t border-foreground/10 pt-3">
                                                <span className="text-xs text-muted-foreground">
                                                    Suggested form fill: {suggestion.suggestedAction.channel} / {suggestion.suggestedAction.status}
                                                </span>
                                                <Button
                                                    type="button"
                                                    variant="outline"
                                                    className="h-8 text-xs"
                                                    onClick={() => applySuggestionToForm(suggestion)}
                                                >
                                                    Use in form
                                                </Button>
                                            </div>
                                        )}
                                    </div>
                                ))
                            )}
                        </div>
                    </div>
                </div>
            )}
        </div>
    );
}
