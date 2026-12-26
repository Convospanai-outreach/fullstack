"use client";

import { useEffect, useState } from "react";
import { X } from "lucide-react";
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogFooter,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/Input";
import { Textarea } from "@/components/ui/textarea";
import { Button } from "@/components/ui/button";
import { findStepDefinition } from "./stepDefinitions";
import { PIPELINE_STAGES, PIPELINE_LABELS } from "@/lib/crm/leadStageTransitions";
import type { SequenceStepItem } from "./SequenceCanvas";
import { lintEmail } from "@/lib/campaigns/editorialLinter";
import { SCORING_STRATEGY_IDS } from "@/lib/campaigns/strategies";
import DraftScorePanel from "./DraftScorePanel";
import DraftWithAiPanel from "./DraftWithAiPanel";

type ConditionConfig = {
    leadStatusIn?: string[];
    leadStatusNotIn?: string[];
    pipelineStateIn?: string[];
    pipelineStateNotIn?: string[];
    hasEmail?: boolean;
    intentScoreGte?: number;
    churnRiskGte?: number;
    clusterLabelIn?: string[];
};

const CLUSTER_LABELS = ["HIGH_VALUE", "AT_RISK", "DORMANT", "NEW"];

function parseCondition(body: string | null): ConditionConfig {
    if (!body) return {};
    try {
        const parsed = JSON.parse(body);
        return parsed && typeof parsed === "object" ? parsed : {};
    } catch {
        return {};
    }
}

function TagInput({
    label,
    hint,
    values,
    onChange,
}: {
    label: string;
    hint: string;
    values: string[];
    onChange: (next: string[]) => void;
}) {
    const [draft, setDraft] = useState("");

    function commit() {
        const value = draft.trim();
        if (value && !values.includes(value)) onChange([...values, value]);
        setDraft("");
    }

    return (
        <div className="space-y-1.5">
            <label className="text-sm text-muted-foreground">{label}</label>
            <div className="flex flex-wrap gap-1.5 rounded-md border border-foreground/10 bg-foreground/40 p-2">
                {values.map((v) => (
                    <span
                        key={v}
                        className="inline-flex items-center gap-1 rounded bg-foreground/10 px-2 py-0.5 text-xs text-foreground"
                    >
                        {v}
                        <button
                            type="button"
                            onClick={() => onChange(values.filter((x) => x !== v))}
                            className="text-muted-foreground hover:text-foreground"
                        >
                            <X className="h-3 w-3" />
                        </button>
                    </span>
                ))}
                <input
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                        if (e.key === "Enter" || e.key === ",") {
                            e.preventDefault();
                            commit();
                        }
                    }}
                    onBlur={commit}
                    placeholder={hint}
                    className="min-w-[8rem] flex-1 bg-transparent text-sm text-foreground outline-none placeholder:text-muted-foreground"
                />
            </div>
        </div>
    );
}

function StageChips({
    label,
    selected,
    onChange,
}: {
    label: string;
    selected: string[];
    onChange: (next: string[]) => void;
}) {
    return (
        <div className="space-y-1.5">
            <label className="text-sm text-muted-foreground">{label}</label>
            <div className="flex flex-wrap gap-1.5">
                {PIPELINE_STAGES.map((stage) => {
                    const active = selected.includes(stage);
                    return (
                        <button
                            key={stage}
                            type="button"
                            onClick={() =>
                                onChange(active ? selected.filter((s) => s !== stage) : [...selected, stage])
                            }
                            className={`rounded-full border px-2.5 py-1 text-xs transition-colors ${active
                                    ? "border-primary/30 bg-primary/20 text-primary"
                                    : "border-foreground/10 text-muted-foreground hover:bg-foreground/5"
                                }`}
                        >
                            {PIPELINE_LABELS[stage] || stage}
                        </button>
                    );
                })}
            </div>
        </div>
    );
}

export default function StepEditorDialog({
    step,
    open,
    onOpenChange,
    onSave,
    strategies = [],
    campaignId,
}: {
    step: SequenceStepItem | null;
    open: boolean;
    onOpenChange: (open: boolean) => void;
    onSave: (updated: SequenceStepItem) => void;
    // The campaign's strategies; the editorial linter (S4) reviews email text while it is on.
    strategies?: string[];
    // Needed to score a draft; without it the score button is not shown.
    campaignId?: string | undefined;
}) {
    const def = step ? findStepDefinition(step.stepType) : undefined;

    const [delayDays, setDelayDays] = useState(0);
    const [delayHours, setDelayHours] = useState(0);
    const [subject, setSubject] = useState("");
    const [body, setBody] = useState("");
    const [condition, setCondition] = useState<ConditionConfig>({});
    const [templateName, setTemplateName] = useState("");
    const [templateLanguage, setTemplateLanguage] = useState("en_US");

    useEffect(() => {
        if (!step) return;
        setDelayDays(step.delayDays || 0);
        setDelayHours(step.delayHours || 0);
        setSubject(step.subject || "");
        setTemplateName(step.whatsappTemplateName || "");
        setTemplateLanguage(step.whatsappTemplateLanguage || "en_US");
        if (def?.isCondition) {
            setCondition(parseCondition(step.body));
            setBody("");
        } else {
            setBody(step.body || "");
            setCondition({});
        }
    }, [step, def?.isCondition]);

    if (!step || !def) return null;
    const isWhatsApp = step.stepType === "WHATSAPP";
    const template = templateName.trim();
    const templateError = isWhatsApp && template
        ? !/^[a-z0-9_]{1,512}$/.test(template)
            ? "Template names use lowercase letters, numbers and underscores."
            : !/^[A-Za-z]{2,3}(_[A-Za-z0-9]{2,4})?$/.test(templateLanguage.trim())
                ? "Use a language code like en_US."
                : null
        : null;

    function handleSave() {
        if (!step || templateError) return;
        onSave({
            ...step,
            ...(isWhatsApp ? { whatsappTemplateName: template || null, whatsappTemplateLanguage: template ? templateLanguage.trim() : null } : {}),
            delayDays: Math.max(0, delayDays),
            delayHours: Math.max(0, Math.min(23, delayHours)),
            subject: def?.hasSubject ? subject.trim() || null : step.subject,
            body: def?.isCondition ? JSON.stringify(condition) : def?.hasMessageBody ? body.trim() || null : step.body,
        });
        onOpenChange(false);
    }

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent className="max-w-lg">
                <DialogHeader>
                    <DialogTitle>{def.isCondition ? "Lead condition" : `Edit: ${def.label}`}</DialogTitle>
                </DialogHeader>

                <div className="space-y-4">
                    {!def.isCondition && (
                        <div className="grid grid-cols-2 gap-4">
                            <div className="space-y-1.5">
                                <label htmlFor="sequence-stepeditordialog-wait-days" className="text-sm text-muted-foreground">Wait (days)</label>
                                <Input id="sequence-stepeditordialog-wait-days"
                                    type="number"
                                    min={0}
                                    value={delayDays}
                                    onChange={(e) => setDelayDays(Number(e.target.value) || 0)}
                                />
                            </div>
                            <div className="space-y-1.5">
                                <label htmlFor="sequence-stepeditordialog-wait-hours" className="text-sm text-muted-foreground">Wait (hours)</label>
                                <Input id="sequence-stepeditordialog-wait-hours"
                                    type="number"
                                    min={0}
                                    max={23}
                                    value={delayHours}
                                    onChange={(e) => setDelayHours(Number(e.target.value) || 0)}
                                />
                            </div>
                        </div>
                    )}

                    {def.hasSubject && (
                        <div className="space-y-1.5">
                            <label htmlFor="sequence-stepeditordialog-subject" className="text-sm text-muted-foreground">Subject</label>
                            <Input id="sequence-stepeditordialog-subject" value={subject} onChange={(e) => setSubject(e.target.value)} placeholder="Email subject" />
                        </div>
                    )}

                    {isWhatsApp && (
                        <div className="space-y-1.5">
                            <div className="grid grid-cols-[1fr_7rem] gap-2">
                                <div className="space-y-1.5">
                                    <label htmlFor="wa-template" className="text-sm text-muted-foreground">Approved template (optional)</label>
                                    <Input id="wa-template" value={templateName} onChange={(e) => setTemplateName(e.target.value)} placeholder="guide_ready" />
                                </div>
                                <div className="space-y-1.5">
                                    <label htmlFor="wa-template-language" className="text-sm text-muted-foreground">Language</label>
                                    <Input id="wa-template-language" value={templateLanguage} onChange={(e) => setTemplateLanguage(e.target.value)} placeholder="en_US" />
                                </div>
                            </div>
                            <p className="text-xs text-muted-foreground">
                                With a template, the step sends it automatically to leads who opted in to WhatsApp; the message box below holds its
                                values, one per line ({"{first_name}"} works). If the template isn&apos;t approved or the lead can&apos;t get it, the step is
                                skipped. Without a template, a free-text message needs a person to send it.
                            </p>
                            {templateError && <p className="text-xs text-destructive">{templateError}</p>}
                        </div>
                    )}

                    {def.hasMessageBody && (
                        <div className="space-y-1.5">
                            <label className="text-sm text-muted-foreground">{isWhatsApp && template ? "Template values (one per line)" : def.hasSubject ? "Body" : "Message"}</label>
                            <Textarea
                                value={body}
                                onChange={(e) => setBody(e.target.value)}
                                rows={def.hasSubject ? 8 : 4}
                                placeholder={def.hasSubject ? "Email body" : "Message content"}
                            />
                            {def.hasSubject && campaignId && (
                                <DraftWithAiPanel campaignId={campaignId} subject={subject} body={body} onDraft={(d) => { setSubject(d.subject); setBody(d.body); }} />
                            )}
                            {def.hasSubject && campaignId && strategies.some((id) => (SCORING_STRATEGY_IDS as readonly string[]).includes(id)) && (
                                <DraftScorePanel campaignId={campaignId} subject={subject} body={body} />
                            )}
                            {def.hasSubject && strategies.includes("S4") && body.trim() && (() => {
                                const lint = lintEmail(body);
                                return (
                                    <div className="rounded-md border border-border p-2.5 text-xs" aria-label="Editorial linter">
                                        <p className={`font-semibold ${lint.passed ? "text-success dark:text-success" : "text-warning dark:text-warning"}`}>
                                            Editorial score {lint.score}/100{lint.passed ? "" : " - worth a second look"}
                                        </p>
                                        {lint.findings.map((finding) => <p key={finding} className="mt-1 text-muted-foreground">{finding}</p>)}
                                    </div>
                                );
                            })()}
                        </div>
                    )}

                    {def.isCondition && (
                        <>
                            <p className="text-xs text-muted-foreground">
                                A lead must match every filter set below to continue past this step. Leave a filter
                                empty to skip it.
                            </p>
                            <TagInput
                                label="Lead status is one of"
                                hint="e.g. CONTACTED, REPLIED — Enter to add"
                                values={condition.leadStatusIn || []}
                                onChange={(v) => setCondition((c) => ({ ...c, leadStatusIn: v }))}
                            />
                            <TagInput
                                label="Lead status is NOT one of"
                                hint="e.g. LOST, STOPPED — Enter to add"
                                values={condition.leadStatusNotIn || []}
                                onChange={(v) => setCondition((c) => ({ ...c, leadStatusNotIn: v }))}
                            />
                            <StageChips
                                label="Pipeline stage is one of"
                                selected={condition.pipelineStateIn || []}
                                onChange={(v) => setCondition((c) => ({ ...c, pipelineStateIn: v }))}
                            />
                            <StageChips
                                label="Pipeline stage is NOT one of"
                                selected={condition.pipelineStateNotIn || []}
                                onChange={(v) => setCondition((c) => ({ ...c, pipelineStateNotIn: v }))}
                            />
                            <div className="space-y-1.5">
                                <span className="text-sm text-muted-foreground">Cohort is one of</span>
                                <div className="flex flex-wrap gap-1.5">
                                    {CLUSTER_LABELS.map((cluster) => {
                                        const selected = condition.clusterLabelIn || [];
                                        const active = selected.includes(cluster);
                                        return (
                                            <button
                                                key={cluster}
                                                type="button"
                                                onClick={() =>
                                                    setCondition((c) => ({
                                                        ...c,
                                                        clusterLabelIn: active
                                                            ? selected.filter((s) => s !== cluster)
                                                            : [...selected, cluster],
                                                    }))
                                                }
                                                className={`rounded-full border px-2.5 py-1 text-xs transition-colors ${active
                                                        ? "border-primary/30 bg-primary/20 text-primary"
                                                        : "border-foreground/10 text-muted-foreground hover:bg-foreground/5"
                                                    }`}
                                            >
                                                {cluster.replace(/_/g, " ")}
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                            <div className="grid grid-cols-2 gap-4">
                                <div className="space-y-1.5">
                                    <label htmlFor="sequence-stepeditordialog-min-intent-score" className="text-sm text-muted-foreground">Min. intent score (%)</label>
                                    <Input id="sequence-stepeditordialog-min-intent-score"
                                        type="number"
                                        min={0}
                                        max={100}
                                        value={condition.intentScoreGte !== undefined ? Math.round(condition.intentScoreGte * 100) : ""}
                                        placeholder="Any"
                                        onChange={(e) => {
                                            const raw = e.target.value;
                                            setCondition((c) => {
                                                const { intentScoreGte: _intentScoreGte, ...rest } = c;
                                                return raw === "" ? rest : { ...rest, intentScoreGte: Math.max(0, Math.min(100, Number(raw))) / 100 };
                                            });
                                        }}
                                    />
                                </div>
                                <div className="space-y-1.5">
                                    <label htmlFor="sequence-stepeditordialog-min-churn-risk" className="text-sm text-muted-foreground">Min. churn risk (%)</label>
                                    <Input id="sequence-stepeditordialog-min-churn-risk"
                                        type="number"
                                        min={0}
                                        max={100}
                                        value={condition.churnRiskGte !== undefined ? Math.round(condition.churnRiskGte * 100) : ""}
                                        placeholder="Any"
                                        onChange={(e) => {
                                            const raw = e.target.value;
                                            setCondition((c) => {
                                                const { churnRiskGte: _churnRiskGte, ...rest } = c;
                                                return raw === "" ? rest : { ...rest, churnRiskGte: Math.max(0, Math.min(100, Number(raw))) / 100 };
                                            });
                                        }}
                                    />
                                </div>
                            </div>
                            <div className="space-y-1.5">
                                <label htmlFor="sequence-stepeditordialog-requires-an-email-address" className="text-sm text-muted-foreground">Requires an email address</label>
                                <select id="sequence-stepeditordialog-requires-an-email-address" aria-label="Requires an email address"
                                    value={condition.hasEmail === undefined ? "any" : condition.hasEmail ? "yes" : "no"}
                                    onChange={(e) => {
                                        const v = e.target.value;
                                        setCondition((c) => {
                                            const { hasEmail: _hasEmail, ...rest } = c;
                                            return v === "any" ? rest : { ...rest, hasEmail: v === "yes" };
                                        });
                                    }}
                                    className="w-full rounded-md border border-foreground/10 bg-foreground/40 px-3 py-2 text-sm text-foreground"
                                >
                                    <option value="any">Doesn&apos;t matter</option>
                                    <option value="yes">Must have an email</option>
                                    <option value="no">Must NOT have an email</option>
                                </select>
                            </div>
                        </>
                    )}
                </div>

                <DialogFooter>
                    <Button variant="outline" onClick={() => onOpenChange(false)}>
                        Cancel
                    </Button>
                    <Button onClick={handleSave} disabled={Boolean(templateError)}>Save step</Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
