"use client";

import { handleNoSendingChannel } from "@/lib/campaigns/noSendingChannelToast";
import { useCallback, useEffect, useState } from "react";
import { toast } from "sonner";
import { Loader2 } from "lucide-react";
import { getBrowserApiUrl } from "@/lib/api/browserBase";
import AIPanel from "./AIPanel";
import SequenceCanvas, { SequenceStepItem } from "./SequenceCanvas";
import StrategyPicker from "@/components/campaigns/StrategyPicker";
import { preflightFromConfig, strategiesFromConfig } from "@/lib/campaigns/strategies";
import type { PreflightBrief } from "@/lib/campaigns/preflight";
import { SequenceMailbox } from "./SenderScheduleNode";
import MergeFieldCheck from "./MergeFieldCheck";
import { confirmAction } from "@/components/ui/confirmAction";

interface SequenceStepFromApi {
    id: string;
    stepType: string;
    stepOrder: number;
    delayDays: number;
    delayHours: number;
    subject: string | null;
    body: string | null;
    whatsappTemplateName?: string | null;
    whatsappTemplateLanguage?: string | null;
}

const toItem = (s: SequenceStepFromApi): SequenceStepItem => ({
    id: s.id,
    stepType: s.stepType,
    delayDays: s.delayDays,
    delayHours: s.delayHours,
    subject: s.subject,
    body: s.body,
    whatsappTemplateName: s.whatsappTemplateName ?? null,
    whatsappTemplateLanguage: s.whatsappTemplateLanguage ?? null,
});

export default function SequenceTab({ campaignId }: { campaignId: string }) {
    const [loading, setLoading] = useState(true);
    const [mergeCheckOpen, setMergeCheckOpen] = useState(false);
    const [savedCount, setSavedCount] = useState(0);
    const [saving, setSaving] = useState(false);
    const [enrolling, setEnrolling] = useState(false);
    const [steps, setSteps] = useState<SequenceStepItem[]>([]);
    const [senderMailboxIds, setSenderMailboxIds] = useState<string[]>([]);
    const [timezone, setTimezone] = useState("UTC");
    const [mailboxes, setMailboxes] = useState<SequenceMailbox[]>([]);
    const [linkedinLocked, setLinkedinLocked] = useState(true);
    const [strategies, setStrategies] = useState<string[]>([]);
    const [objective, setObjective] = useState("");
    const [brief, setBrief] = useState<PreflightBrief>({});
    const [strategyOpen, setStrategyOpen] = useState(false);
    const [icp, setIcp] = useState<{ name: string; criteria: unknown } | null>(null);
    const [savingStrategy, setSavingStrategy] = useState(false);

    useEffect(() => {
        let cancelled = false;
        fetch(`/api/campaigns/${campaignId}`)
            .then((res) => (res.ok ? res.json() : null))
            .then((campaign) => {
                if (cancelled || !campaign) return;
                setStrategies(strategiesFromConfig(campaign.aiConfig));
                setBrief(preflightFromConfig(campaign.aiConfig));
                setObjective(typeof campaign.aiConfig?.goal === "string" ? campaign.aiConfig.goal : "");
                if (typeof campaign.icpId === "string") {
                    fetch("/api/proxy/icp-builder/list")
                        .then((res) => (res.ok ? res.json() : null))
                        .then((data) => {
                            const found = (data?.icps || []).find((i: { id: string }) => i.id === campaign.icpId);
                            if (!cancelled && found) setIcp({ name: found.name, criteria: found.criteria });
                        })
                        .catch(() => {});
                }
            })
            .catch(() => {});
        return () => {
            cancelled = true;
        };
    }, [campaignId]);

    async function saveStrategy() {
        setSavingStrategy(true);
        try {
            const res = await fetch(`/api/campaigns/${campaignId}`, {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ strategies, objective, preflight: brief }),
            });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || "Failed to save the strategy");
            toast.success("Strategy saved");
            setStrategyOpen(false);
        } catch (error: any) {
            toast.error(error?.message || "Failed to save the strategy");
        } finally {
            setSavingStrategy(false);
        }
    }

    useEffect(() => {
        let cancelled = false;

        async function load() {
            setLoading(true);
            try {
                const [sequenceRes, mailboxesRes, defaultRes] = await Promise.all([
                    fetch(getBrowserApiUrl(`/campaigns/${campaignId}/sequence`), { cache: "no-store" }),
                    fetch(getBrowserApiUrl("/integrations/google/mailboxes"), { cache: "no-store" }),
                    fetch(getBrowserApiUrl("/settings/default-sender"), { cache: "no-store" }).catch(() => null),
                ]);

                if (!sequenceRes.ok) throw new Error("Failed to load sequence");
                const sequenceData = await sequenceRes.json();
                const mailboxesData = mailboxesRes.ok ? await mailboxesRes.json() : { mailboxes: [] };

                const defaults = defaultRes?.ok ? await defaultRes.json() : null;
                if (cancelled) return;

                const loadedSteps: SequenceStepFromApi[] = sequenceData.steps || [];
                setSteps(loadedSteps.map(toItem));
                setSenderMailboxIds(sequenceData.sequence?.senderMailboxIds ?? (defaults?.mailboxId ? [defaults.mailboxId] : []));
                setTimezone(sequenceData.sequence?.timezone || "UTC");
                setLinkedinLocked(Boolean(sequenceData.linkedinLocked));
                setMailboxes(Array.isArray(mailboxesData.mailboxes) ? mailboxesData.mailboxes.filter((mailbox: SequenceMailbox) => !defaults || defaults.choices?.some((choice: { id: string }) => choice.id === mailbox.id)) : []);
            } catch (error: any) {
                if (!cancelled) toast.error(error?.message || "Failed to load sequence");
            } finally {
                if (!cancelled) setLoading(false);
            }
        }

        load();
        return () => {
            cancelled = true;
        };
    }, [campaignId]);

    const handleSenderScheduleChange = useCallback((update: { senderMailboxIds?: string[]; timezone?: string }) => {
        if (update.senderMailboxIds !== undefined) setSenderMailboxIds(update.senderMailboxIds);
        if (update.timezone !== undefined) setTimezone(update.timezone);
    }, []);

    async function handleSave() {
        setSaving(true);
        try {
            const res = await fetch(getBrowserApiUrl(`/campaigns/${campaignId}/sequence`), {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    steps: steps.map((s, index) => ({
                        id: s.id,
                        stepType: s.stepType,
                        stepOrder: index,
                        delayDays: s.delayDays,
                        delayHours: s.delayHours,
                        subject: s.subject ?? undefined,
                        body: s.body ?? undefined,
                        whatsappTemplateName: s.whatsappTemplateName ?? null,
                        whatsappTemplateLanguage: s.whatsappTemplateLanguage ?? null,
                    })),
                    senderMailboxIds,
                    timezone,
                }),
            });
            const data = await res.json();
            if (!res.ok) {
                toast.error(data.error || "Failed to save sequence");
                return;
            }
            const savedSteps: SequenceStepFromApi[] = data.steps || [];
            setSteps(savedSteps.map(toItem));
            setSavedCount((n) => n + 1);
            toast.success("Sequence saved");
        } catch (error: any) {
            toast.error(error?.message || "Failed to save sequence");
        } finally {
            setSaving(false);
        }
    }

    async function handleEnroll() {
        const confirmed = await confirmAction(
            "Enroll every lead assigned to this campaign into the currently saved sequence? " +
                "Unsaved edits will not be included, and this starts sending real outbound steps - there is no undo.",
            "Enroll leads"
        );
        if (!confirmed) return;

        setEnrolling(true);
        try {
            const res = await fetch(getBrowserApiUrl(`/campaigns/${campaignId}/sequence/enroll`), {
                method: "POST",
            });
            const data = await res.json();
            if (!res.ok) {
                if (handleNoSendingChannel(data)) return;
                toast.error(data.error || "Failed to enroll leads");
                return;
            }
            if (data.status === "pending_approval") {
                toast.info(data.message || "Approval requested - start this campaign again once it is approved");
                return;
            }
            if (data.enrolled > 0) {
                toast.success(
                    `Enrolled ${data.enrolled} lead${data.enrolled === 1 ? "" : "s"}` +
                        (data.alreadyEnrolled > 0 ? ` (${data.alreadyEnrolled} already enrolled)` : "")
                );
            } else if (data.candidates === 0) {
                toast.info(data.message || "No leads are assigned to this campaign");
            } else {
                toast.info("All assigned leads are already enrolled");
            }
        } catch (error: any) {
            toast.error(error?.message || "Failed to enroll leads");
        } finally {
            setEnrolling(false);
        }
    }

    if (loading) {
        return (
            <div className="flex h-96 items-center justify-center">
                <Loader2 className="h-6 w-6 animate-spin text-muted-foreground" />
            </div>
        );
    }

    return (
        <div className="flex h-[720px] gap-4">
            <AIPanel />

            <div className="flex flex-1 flex-col overflow-hidden rounded-lg border border-border">
                <div className="flex items-center justify-end gap-2 border-b border-border bg-card p-3">
                    <button
                        type="button"
                        onClick={() => setStrategyOpen((open) => !open)}
                        className="mr-auto inline-flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm font-medium transition hover:bg-muted"
                    >
                        Strategy{strategies.length > 0 ? ` (${strategies.length})` : ""}
                    </button>
                    <button
                        type="button"
                        onClick={() => setMergeCheckOpen((open) => !open)}
                        className="inline-flex items-center gap-2 rounded-md border border-border px-3 py-2 text-sm font-medium transition hover:bg-muted"
                    >
                        Check merge fields
                    </button>
                    <button
                        type="button"
                        data-write onClick={handleEnroll}
                        disabled={saving || enrolling || steps.length === 0}
                        className="inline-flex items-center gap-2 rounded-md bg-success px-4 py-2 text-sm font-medium text-primary-foreground transition hover:bg-success disabled:opacity-60"
                    >
                        {enrolling && <Loader2 className="h-4 w-4 animate-spin" />}
                        {enrolling ? "Enrolling..." : "Enroll leads"}
                    </button>
                    <button
                        type="button"
                        data-write onClick={handleSave}
                        disabled={saving || enrolling}
                        className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition hover:bg-primary disabled:opacity-60"
                    >
                        {saving && <Loader2 className="h-4 w-4 animate-spin" />}
                        {saving ? "Saving..." : "Save sequence"}
                    </button>
                </div>
                {mergeCheckOpen && <MergeFieldCheck campaignId={campaignId} savedCount={savedCount} />}
                {strategyOpen && (
                    <div className="max-h-80 space-y-3 overflow-auto border-b border-border bg-card p-4">
                        <StrategyPicker
                            value={strategies}
                            objective={objective}
                            icp={icp}
                            brief={brief}
                            onBriefChange={setBrief}
                            onChange={(next, nextObjective) => {
                                setStrategies(next);
                                setObjective(nextObjective);
                            }}
                            disabled={savingStrategy}
                        />
                        <button
                            type="button"
                            data-write onClick={saveStrategy}
                            disabled={savingStrategy}
                            className="inline-flex items-center gap-2 rounded-md bg-primary px-4 py-2 text-sm font-medium text-primary-foreground transition hover:bg-primary disabled:opacity-60"
                        >
                            {savingStrategy && <Loader2 className="h-4 w-4 animate-spin" />}
                            {savingStrategy ? "Saving..." : "Save strategy"}
                        </button>
                    </div>
                )}
                <div className="flex-1">
                    <SequenceCanvas
                        steps={steps}
                        onStepsChange={setSteps}
                        senderMailboxIds={senderMailboxIds}
                        mailboxes={mailboxes}
                        timezone={timezone}
                        onSenderScheduleChange={handleSenderScheduleChange}
                        linkedinLocked={linkedinLocked}
                        strategies={strategies}
                        campaignId={campaignId}
                        disabled={saving || enrolling}
                    />
                </div>
            </div>
        </div>
    );
}
