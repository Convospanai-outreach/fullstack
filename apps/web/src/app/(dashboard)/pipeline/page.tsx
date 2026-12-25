"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import {
    Plus,
    Sparkles,
    ArrowRight,
    Clock,
    DollarSign,
    Zap
} from "lucide-react";
import { toast } from "sonner";
import { formatDistanceToNow } from "date-fns";
import { getBrowserApiUrl } from "@/lib/api/browserBase";
import { TaskWidget } from "@/components/dashboard/TaskWidget";

const PAGE = 100; // leads a column starts with, and how many "Show more" adds
const MAX_PAGE = 500; // the most GET /leads returns in one call
const STAGES = ["COLD", "WARM", "HOT", "COORDINATING", "MEETING_CONFIRMED", "COMPLETED"];

const STAGE_CONFIG: Record<string, { color: string; dot: string; label: string }> = {
    COLD:             { color: "text-primary",     dot: "bg-primary",     label: "Cold" },
    WARM:             { color: "text-warning",     dot: "bg-warning",     label: "Warm" },
    HOT:              { color: "text-destructive", dot: "bg-destructive", label: "Hot 🔥" },
    COORDINATING:     { color: "text-primary",  dot: "bg-primary",  label: "Coordinating" },
    MEETING_CONFIRMED:{ color: "text-success",     dot: "bg-success",     label: "Meeting Booked" },
    COMPLETED:        { color: "text-success",     dot: "bg-success",     label: "Completed ✓" },
};

async function read(path: string): Promise<any> {
    try {
        const res = await fetch(getBrowserApiUrl(path));
        return res.ok ? await res.json() : null;
    } catch {
        return null;
    }
}

async function readColumn(stage: string, size: number): Promise<{ leads: any[]; total: number } | null> {
    const pages = await Promise.all(Array.from({ length: Math.ceil(size / MAX_PAGE) }, (_, i) =>
        read(`/leads?pipelineState=${stage}&limit=${Math.min(size - i * MAX_PAGE, MAX_PAGE)}&offset=${i * MAX_PAGE}`)));
    return pages.includes(null) ? null : { leads: pages.flatMap((page) => page.leads), total: pages[0].total };
}

export default function PipelinePage() {
    const [leads, setLeads] = useState<any[]>([]);
    const [totals, setTotals] = useState<Record<string, number | null>>({}); // null: that column could not be loaded
    const boardLoad = useRef(0); // counts loads of the whole board, so an answer to an older one is dropped
    const sizes = useRef<Record<string, number>>({}); // leads asked for per column, PAGE unless "Show more" was pressed
    const [loadingMore, setLoadingMore] = useState(false);
    const [stats, setStats] = useState<any>({ totalValue: 0 });
    const [loading, setLoading] = useState(true);
    const [aiSuggestions, setAiSuggestions] = useState<any[]>([]);
    const [aiSuggestionsLeadId, setAiSuggestionsLeadId] = useState<string | null>(null);
    const [tasksAdded, setTasksAdded] = useState(0);
    const [acceptingIndex, setAcceptingIndex] = useState<number | null>(null);
    const [movingLeadId, setMovingLeadId] = useState<string | null>(null);
    const [quietDays, setQuietDays] = useState<Record<string, number>>({});

    useEffect(() => {
        loadData();
    }, []);

    const loadData = async () => {
        const load = ++boardLoad.current;
        // An extra: when it fails, the board only misses the "Quiet" badges.
        fetch(getBrowserApiUrl("/lead-stages/quiet"))
            .then((res) => (res.ok ? res.json() : { leads: [] }))
            .then(({ leads }) => setQuietDays(Object.fromEntries(leads.map((l: any) => [l.leadId, l.quietDays]))))
            .catch(() => setQuietDays({}));
        // One call per column: the leads changed last come first, so a single one would leave out the deals that wait longest.
        const [statsData, ...columns] = await Promise.all([
            read("/pipeline/stats"),
            ...STAGES.map((stage) => readColumn(stage, sizes.current[stage] ?? PAGE)),
        ]);

        if (load !== boardLoad.current) return;
        setLeads([...new Map(columns.flatMap((column) => column?.leads ?? []).map((lead) => [lead.id, lead])).values()]);
        setTotals(Object.fromEntries(STAGES.map((stage, i) => [stage, columns[i]?.total ?? null])));
        if (statsData) setStats(statsData.data || { totalValue: 0 });
        if (!statsData || columns.includes(null)) toast.error("Failed to load pipeline data");
        setLoading(false);
    };

    // Loads the whole board again: a lead that changed meanwhile is then in one column only, and none is missed.
    const showMore = async (stage: string) => {
        sizes.current[stage] = (sizes.current[stage] ?? PAGE) + PAGE;
        setLoadingMore(true);
        await loadData();
        setLoadingMore(false);
    };

    const analyzeLead = async (leadId: string) => {
        toast.promise(
            fetch(getBrowserApiUrl("/pipeline/ai/analyze"), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ leadId, action: "suggestTasks" })
            }).then(async r => {
                const data = await r.json();
                setAiSuggestions(data.data || []);
                setAiSuggestionsLeadId(leadId);
                return data.data;
            }),
            {
                loading: 'AI is analyzing conversation history...',
                success: 'Tasks suggested!',
                error: 'AI analysis failed',
            }
        );
    };

    const acceptSuggestion = async (suggestion: any, index: number) => {
        if (!aiSuggestionsLeadId) return;
        setAcceptingIndex(index);
        try {
            const res = await fetch(getBrowserApiUrl("/pipeline/tasks"), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    leadId: aiSuggestionsLeadId,
                    title: suggestion.title,
                    description: suggestion.description,
                    priority: String(suggestion.priority || "medium").toUpperCase(),
                }),
            });
            if (!res.ok) throw new Error("Failed to create task");
            toast.success("Task created");
            setTasksAdded(n => n + 1);
            setAiSuggestions(prev => prev.filter((_, i) => i !== index));
        } catch (error) {
            toast.error("Failed to accept suggestion");
        } finally {
            setAcceptingIndex(null);
        }
    };

    const moveLead = async (leadId: string, newStage: string) => {
        setMovingLeadId(leadId);
        try {
            const res = await fetch(getBrowserApiUrl(`/pipeline/leads/${leadId}`), {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ status: newStage })
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data?.error || "Failed to move lead");
            toast.success(`Moved to ${STAGE_CONFIG[newStage]?.label || newStage}`);
            await loadData();
        } catch (error: any) {
            toast.error(error?.message || "Failed to move lead");
        } finally {
            setMovingLeadId(null);
        }
    };

    if (loading) return <div className="flex p-20 justify-center"><Sparkles className="animate-spin text-primary" /></div>;

    return (
        <div className="max-w-[1600px] mx-auto space-y-8 animate-in fade-in duration-500">
            {/* Header / Stats */}
            <div className="flex justify-between items-end">
                <div>
                    <h1 className="text-3xl font-bold text-foreground tracking-tight flex items-center gap-3">
                        Sales Pipeline <Sparkles className="w-6 h-6 text-primary" />
                    </h1>
                    <p className="text-muted-foreground mt-1">Manage your deals and track conversion across stages.</p>
                </div>
                <div className="flex gap-4">
                    <div className="bg-card p-4 rounded-lg flex items-center gap-4 border border-border/50">
                        <div className="w-10 h-10 rounded-md bg-success/10 flex items-center justify-center text-success">
                            <DollarSign className="w-5 h-5" />
                        </div>
                        <div>
                            <div className="text-[10px] uppercase font-bold text-muted-foreground tracking-widest">Pipeline Value</div>
                            <div className="text-xl font-bold text-foreground">${stats.totalValue?.toLocaleString() || 0}</div>
                        </div>
                    </div>
                </div>
            </div>

            {/* The key reloads the list when a suggestion was accepted. */}
            <TaskWidget key={tasksAdded} />

            {/* Pipeline Board */}
            <div className="flex gap-6 overflow-x-auto pb-8 custom-scrollbar min-h-[70vh]">
                {STAGES.map(stage => {
                    const cfg = STAGE_CONFIG[stage];
                    const stageLeads = leads.filter(l => l.pipelineState === stage);
                    return (
                    <div key={stage} className="min-w-[320px] flex-1 flex flex-col gap-4">
                        <div className="flex items-center justify-between px-2">
                            <div className="flex items-center gap-2">
                                <span className={`w-2 h-2 rounded-full ${cfg.dot}`} />
                                <h3 className={`font-bold text-xs uppercase tracking-widest ${cfg.color}`}>{cfg.label}</h3>
                                <span className="text-[10px] bg-muted px-2 py-0.5 rounded-full text-muted-foreground">
                                    {totals[stage] ?? "–"}
                                </span>
                            </div>
                        </div>

                        <div className="flex-1 flex flex-col gap-3 rounded-lg bg-card/50 p-2 border border-border/50">
                            {stageLeads.map(lead => {
                                const score = lead.intentScore ?? 0;
                                const scorePct = Math.round(score * 100);
                                const tier: string = lead.pipelineState || "COLD";
                                const tierCfg = STAGE_CONFIG[tier] || STAGE_CONFIG["COLD"];
                                return (
                                <div
                                    key={lead.id}
                                    className="glass p-4 hover:border-primary/30 transition-all group relative cursor-pointer active:scale-95"
                                >
                                    <div className="flex justify-between items-start mb-3">
                                        <div className="w-8 h-8 rounded-lg bg-primary flex items-center justify-center text-primary-foreground text-xs font-bold shadow-lg">
                                            {lead.fullName?.[0] || 'L'}
                                        </div>
                                        <div className="flex items-center gap-2">
                                            {tier === "HOT" && quietDays[lead.id] && (
                                                <span className="text-[10px] font-bold text-foreground bg-warning/15 px-2 py-0.5 rounded" title="Nothing from this lead since then">
                                                    Quiet {quietDays[lead.id]} days
                                                </span>
                                            )}
                                            {scorePct > 0 && (
                                                <span className={`text-[10px] font-bold ${tierCfg.color} bg-muted px-2 py-0.5 rounded`}>
                                                    {scorePct}% intent
                                                </span>
                                            )}
                                            <div className="text-[10px] font-bold text-success bg-success/10 px-2 py-0.5 rounded">
                                                ${lead.value || 0}
                                            </div>
                                        </div>
                                    </div>

                                    <div className="font-bold text-foreground text-sm mb-1">{lead.fullName}</div>
                                    <div className="text-xs text-muted-foreground mb-2">{lead.company}</div>

                                    {/* Intent score bar */}
                                    {scorePct > 0 && (
                                        <div className="w-full bg-muted rounded-full h-1 mb-3">
                                            <div
                                                className={`h-1 rounded-full transition-all ${tierCfg.dot}`}
                                                style={{ width: `${scorePct}%` }}
                                            />
                                        </div>
                                    )}

                                    <div className="flex items-center justify-between pt-3 border-t border-border">
                                        <div className="flex items-center gap-2">
                                            <button
                                                data-write
                                                onClick={(e) => { e.stopPropagation(); analyzeLead(lead.id); }}
                                                className="p-1.5 rounded-lg bg-primary/10 text-primary hover:bg-primary/20 transition-all opacity-0 group-hover:opacity-100"
                                                title="AI Analyze"
                                            >
                                                <Zap className="w-3.5 h-3.5" />
                                            </button>
                                            {STAGES.indexOf(tier) < STAGES.length - 1 && (
                                                <select
                                                    data-write
                                                    value=""
                                                    disabled={movingLeadId === lead.id}
                                                    onClick={(e) => e.stopPropagation()}
                                                    onChange={(e) => { if (e.target.value) moveLead(lead.id, e.target.value); }}
                                                    className="text-[10px] font-bold bg-muted text-muted-foreground hover:text-foreground border border-border rounded px-1.5 py-1 disabled:opacity-50"
                                                    title="Move to stage"
                                                >
                                                    <option value="" disabled>Move to…</option>
                                                    {STAGES.slice(STAGES.indexOf(tier) + 1).map(s => (
                                                        <option key={s} value={s}>{STAGE_CONFIG[s]?.label || s}</option>
                                                    ))}
                                                </select>
                                            )}
                                        </div>
                                        <div className="flex items-center gap-1 text-[10px] text-muted-foreground font-medium">
                                            <Clock className="w-3 h-3" /> {formatDistanceToNow(new Date(lead.updatedAt))} ago
                                        </div>
                                    </div>
                                </div>
                                );
                            })}
                            {totals[stage] === null && <p className="py-2 text-center text-xs text-muted-foreground">
                                Could not load these leads.{" "}
                                <button type="button" onClick={() => loadData()} className="text-primary hover:underline">Try again</button>
                            </p>}
                            {(totals[stage] ?? 0) > stageLeads.length && (
                                <p className="py-2 text-center text-xs text-muted-foreground">
                                    Latest {stageLeads.length} of {totals[stage]}.{" "}
                                    <button type="button" disabled={loadingMore} onClick={() => showMore(stage)} className="text-primary hover:underline disabled:opacity-50">Show more</button>
                                </p>
                            )}
                            <Link
                                href={`/leads/new?stage=${stage}`}
                                className="py-3 items-center justify-center flex gap-2 text-[10px] font-bold text-muted-foreground hover:text-foreground uppercase tracking-widest border border-dashed border-border rounded-xl hover:bg-accent transition-all"
                                title="Add lead to stage"
                            >
                                <Plus className="w-3 h-3" /> Add Lead
                            </Link>
                        </div>
                    </div>
                    );
                })}
            </div>

            {/* AI Assistance Overlay (if suggestions exist) */}
            {aiSuggestions.length > 0 && (
                <div className="fixed bottom-10 right-10 w-80 bg-card p-6 border border-primary/30 rounded-xl shadow-2xl animate-in slide-in-from-right-full duration-500 z-50">
                    <div className="flex items-center justify-between mb-4">
                        <div className="flex items-center gap-2 text-primary font-bold text-sm">
                            <Sparkles className="w-4 h-4" /> AI Recommendations
                        </div>
                        <button onClick={() => setAiSuggestions([])} className="text-muted-foreground hover:text-foreground" title="Close"><X className="w-4 h-4" /></button>
                    </div>
                    <div className="space-y-4">
                        {aiSuggestions.map((s, i) => (
                            <div key={i} className="p-3 bg-muted rounded-xl border border-border hover:bg-accent transition-all cursor-pointer">
                                <div className="text-xs font-bold text-foreground mb-1">{s.title}</div>
                                <div className="text-[10px] text-muted-foreground">{s.description}</div>
                                <div className="mt-2 flex items-center justify-between">
                                    <span className="text-[8px] uppercase font-bold text-primary px-1.5 py-0.5 bg-primary/10 rounded">{s.priority}</span>
                                    <button
                                        data-write
                                        onClick={() => acceptSuggestion(s, i)}
                                        disabled={acceptingIndex === i}
                                        className="text-[10px] font-bold text-primary flex items-center gap-1 hover:underline disabled:opacity-50"
                                    >
                                        Accept <ArrowRight className="w-3 h-3" />
                                    </button>
                                </div>
                            </div>
                        ))}
                    </div>
                </div>
            )}
        </div>
    );
}

function X(props: any) {
    return (
        <svg
            {...props}
            xmlns="http://www.w3.org/2000/svg"
            width="24"
            height="24"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
        >
            <path d="M18 6 6 18" />
            <path d="m6 6 12 12" />
        </svg>
    )
}
