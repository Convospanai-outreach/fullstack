"use client";

import { useEffect, useState } from 'react';
import { useSWRConfig } from 'swr';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { GlassCard } from '@/components/ui/GlassCard';
import { toast } from 'sonner';
import {
    ShieldCheck,
    Zap,
    Search,
    Upload,
    ClipboardCheck,
    Users,
    Activity,
    BarChart3,
    Lock as LockIcon,
    Wallet,
    Database,
    Eye,
    Shield,
    TrendingUp
} from 'lucide-react';
import Link from 'next/link';
import { getBrowserApiBase } from "@/lib/api/browserBase";
import { MessageCheckReport, REPORT_URL } from "./MessageCheckReport";
import { PREVIEW_URL, StageRulesPreview } from "./StageRulesPreview";

export default function GovernancePage() {
    const [policy, setPolicy] = useState<any>(null);
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    // Only these are saved: sending the whole policy from a tab opened earlier would undo changes made since.
    const [changes, setChanges] = useState<Record<string, any>>({});
    const { mutate } = useSWRConfig();

    useEffect(() => {
        fetchPolicy();
    }, []);

    const fetchPolicy = async () => {
        try {
            const res = await fetch(getBrowserApiBase() + "/settings/governance");
            const data = await res.json();
            setPolicy(data);
        } catch (err) {
            console.error(err);
            toast.error("Failed to load governance policy");
        } finally {
            setLoading(false);
        }
    };

    const handleUpdate = (field: string, value: any) => {
        setPolicy((prev: any) => ({ ...prev, [field]: value }));
        setChanges((prev) => ({ ...prev, [field]: value }));
    };

    const handleSave = async () => {
        setSaving(true);
        try {
            const res = await fetch(getBrowserApiBase() + "/settings/governance", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(changes)
            });
            if (res.ok) {
                setChanges({});
                if ("usesStageRules" in changes) void mutate(PREVIEW_URL);
                if ("checksMessages" in changes) void mutate(REPORT_URL);
                toast.success("Governance policy updated successfully");
            } else {
                const data = await res.json();
                toast.error(data.error || "Failed to update policy");
            }
        } catch (err) {
            toast.error("Error saving policy");
        } finally {
            setSaving(false);
        }
    };

    if (loading) return <div className="p-8 text-foreground">Loading governance settings...</div>;
    if (!policy) return <div className="p-8 text-foreground">Error loading policy.</div>;

    return (
        <div className="space-y-8 max-w-5xl">
            <div className="flex justify-between items-center">
                <SectionHeader
                    title="Workspace policies"
                    subtitle="Control operational guardrails, rate limits, and compliance logic for your entire organization."
                />
                <Link
                    href="/settings/governance/analytics"
                    className="flex items-center gap-2 px-4 py-2 bg-primary/10 hover:bg-primary/20 text-primary rounded-lg text-sm font-medium transition-all border border-primary/20"
                >
                    <BarChart3 className="w-4 h-4" />
                    View Analytics
                </Link>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                {/* Operational Limits */}
                <GlassCard className="p-6 space-y-6 col-span-1">
                    <div className="flex items-center gap-4 border-b border-border pb-4">
                        <div className="bg-primary/20 p-3 rounded-xl">
                            <Activity className="w-6 h-6 text-primary" />
                        </div>
                        <div>
                            <h3 className="text-lg font-bold text-foreground">Operational Limits</h3>
                            <p className="text-sm text-muted-foreground">Cap maximum daily actions to ensure safety.</p>
                        </div>
                    </div>

                    <div className="space-y-4">
                        <div className="space-y-2">
                            <label htmlFor="governance-page-max-daily-actions-agents" className="text-sm text-muted-foreground">Max Daily Actions (Agents + Campaigns)</label>
                            <input id="governance-page-max-daily-actions-agents" aria-label="Max Daily Actions (Agents + Campaigns)"
                                type="number"
                                value={policy.maxDailyActions}
                                onChange={(e) => handleUpdate("maxDailyActions", parseInt(e.target.value))}
                                className="w-full bg-card border border-input rounded-lg px-4 py-2 text-foreground focus:outline-none focus:border-primary/30"
                            />
                        </div>
                    </div>
                </GlassCard>

                {/* Automation Guardrails */}
                <GlassCard className="p-6 space-y-6 col-span-1">
                    <div className="flex items-center gap-4 border-b border-border pb-4">
                        <div className="bg-primary/20 p-3 rounded-xl">
                            <Zap className="w-6 h-6 text-primary" />
                        </div>
                        <div>
                            <h3 className="text-lg font-bold text-foreground">Platform Guardrails</h3>
                            <p className="text-sm text-muted-foreground">Enable or disable specific automation vectors.</p>
                        </div>
                    </div>

                    <div className="space-y-4">
                        <div className="flex items-center justify-between p-3 bg-muted rounded-lg border border-border">
                            <div className="flex items-center gap-3">
                                <Search className="w-5 h-5 text-muted-foreground" />
                                <span className="text-foreground">Allow Web Scraping</span>
                            </div>
                            <Toggle
                                label="Allow Web Scraping"
                                checked={policy.allowScraping}
                                onChange={(val) => handleUpdate("allowScraping", val)}
                            />
                        </div>
                        <div className="flex items-center justify-between p-3 bg-muted rounded-lg border border-border">
                            <div className="flex items-center gap-3">
                                <Upload className="w-5 h-5 text-muted-foreground" />
                                <span className="text-foreground">Allow CSV Uploads</span>
                            </div>
                            <Toggle
                                label="Allow CSV Uploads"
                                checked={policy.allowUploads}
                                onChange={(val) => handleUpdate("allowUploads", val)}
                            />
                        </div>
                    </div>
                </GlassCard>

                {/* Compliance & Approvals */}
                <GlassCard className="p-6 space-y-6 col-span-full">
                    <div className="flex items-center gap-4 border-b border-border pb-4">
                        <div className="bg-success/20 p-3 rounded-xl">
                            <ClipboardCheck className="w-6 h-6 text-success" />
                        </div>
                        <div>
                            <h3 className="text-lg font-bold text-foreground">Compliance & Approvals</h3>
                            <p className="text-sm text-muted-foreground">Enforce human-in-the-loop workflows for sensitive actions.</p>
                        </div>
                    </div>

                    <div className="flex items-center justify-between p-4 bg-success/20 rounded-xl border border-success/10">
                        <div className="flex items-center gap-4">
                            <div className="bg-success/10 p-2 rounded-lg text-success">
                                <Users className="w-5 h-5" />
                            </div>
                            <div>
                                <div className="text-foreground font-medium">Require Approval for Campaign Launch</div>
                                <div className="text-xs text-muted-foreground">All campaigns must be approved by an Admin before execution.</div>
                            </div>
                        </div>
                        <Toggle
                            label="Require Approval for Campaign Launch"
                            checked={policy.requiresApprovalForCampaign}
                            onChange={(val) => handleUpdate("requiresApprovalForCampaign", val)}
                        />
                    </div>

                    <div className="flex items-center justify-between p-4 bg-success/20 rounded-xl border border-success/10">
                        <div className="flex items-center gap-4">
                            <div className="bg-success/10 p-2 rounded-lg text-success">
                                <ClipboardCheck className="w-5 h-5" />
                            </div>
                            <div>
                                <div className="text-foreground font-medium">Review AI-written messages before they are sent</div>
                                <div className="text-xs text-muted-foreground">Emails and LinkedIn messages written by AI wait for an Admin to approve them, and are held if not approved within 48 hours. Turn off to send them without review.</div>
                            </div>
                        </div>
                        <Toggle
                            label="Review AI-written messages before they are sent"
                            checked={policy.requiresMessageApproval !== false}
                            onChange={(val) => handleUpdate("requiresMessageApproval", val)}
                        />
                    </div>

                    <div className="flex items-center justify-between p-4 bg-success/20 rounded-xl border border-success/10">
                        <div className="flex items-center gap-4">
                            <div className="bg-success/10 p-2 rounded-lg text-success">
                                <ClipboardCheck className="w-5 h-5" />
                            </div>
                            <div>
                                <div className="text-foreground font-medium">Review WhatsApp messages before they are sent</div>
                                <div className="text-xs text-muted-foreground">Messages your team sends by hand, including Inbox replies, wait for an Admin to approve them. Sequence steps are handed to a person to send. Off by default.</div>
                            </div>
                        </div>
                        <Toggle
                            label="Review WhatsApp messages before they are sent"
                            checked={policy.requiresWhatsAppApproval === true}
                            onChange={(val) => handleUpdate("requiresWhatsAppApproval", val)}
                        />
                    </div>

                    <div className="flex items-center justify-between p-4 bg-success/20 rounded-xl border border-success/10">
                        <div className="flex items-center gap-4">
                            <div className="bg-success/10 p-2 rounded-lg text-success">
                                <Users className="w-5 h-5" />
                            </div>
                            <div>
                                <div className="text-foreground font-medium">Check leads before the first message</div>
                                <div className="text-xs text-muted-foreground">A lead that is not Pass in the lead check gets no first message until someone says yes. Leads who wrote to you or filled in your form are never held. When you switch this off, waiting messages go out within a day. Off by default. <Link href="/leads/checks" className="text-primary underline">Read 50 checks first: at least 45 should match your own call</Link></div>
                            </div>
                        </div>
                        <Toggle
                            label="Check leads before the first message"
                            checked={policy.requiresLeadCheck === true}
                            onChange={(val) => handleUpdate("requiresLeadCheck", val)}
                        />
                    </div>

                    <div className="flex items-center justify-between p-4 bg-success/20 rounded-xl border border-success/10">
                        <div className="flex items-center gap-4">
                            <div className="bg-success/10 p-2 rounded-lg text-success">
                                <ClipboardCheck className="w-5 h-5" />
                            </div>
                            <div>
                                <div className="text-foreground font-medium">Check every AI message before it goes out</div>
                                <div className="text-xs text-muted-foreground">An AI editor reads every AI-written email and LinkedIn message and may rewrite it once. A second AI check then looks at the final text for made-up facts, sales pitch and big asks. A message that fails, or that can not be checked, waits in Approvals. Uses one more AI call for each launch email, bulk email and LinkedIn message. Off by default: messages are checked, but none are held.</div>
                            </div>
                        </div>
                        <Toggle
                            label="Check every AI message before it goes out"
                            checked={policy.checksMessages === true}
                            onChange={(val) => handleUpdate("checksMessages", val)}
                        />
                    </div>
                    <MessageCheckReport />

                    <div className="flex items-center justify-between p-4 bg-success/20 rounded-xl border border-success/10">
                        <div className="flex items-center gap-4">
                            <div className="bg-success/10 p-2 rounded-lg text-success">
                                <TrendingUp className="w-5 h-5" />
                            </div>
                            <div>
                                <div className="text-foreground font-medium">Score leads by points</div>
                                <div className="text-xs text-muted-foreground">Clicks, accepted invitations and buying signals give points, and the points decide if a lead is Cold, Warm or Hot. Points fade after 30 days, so quiet leads cool down. A filled in form starts a lead as Warm. A stage set by a person is never lowered. Off by default.</div>
                            </div>
                        </div>
                        <Toggle
                            label="Score leads by points"
                            checked={policy.usesStageRules === true}
                            onChange={(val) => handleUpdate("usesStageRules", val)}
                        />
                    </div>
                    <StageRulesPreview />

                    <div className="flex items-center justify-between p-4 bg-warning/20 rounded-xl border border-warning/10">
                        <div className="flex items-center gap-4">
                            <div className="bg-warning/10 p-2 rounded-lg text-warning">
                                <Eye className="w-5 h-5" />
                            </div>
                            <div>
                                <div className="text-foreground font-medium">Share lead details with connected AI apps</div>
                                <div className="text-xs text-muted-foreground">Off: Claude, ChatGPT and other connected apps do not get lead names, contact details, notes or message text. On: every app any member has connected gets them, and so does its AI provider.</div>
                            </div>
                        </div>
                        <Toggle
                            label="Share lead details with connected AI apps"
                            checked={policy.mcpShareLeadDetails === true}
                            onChange={(val) => handleUpdate("mcpShareLeadDetails", val)}
                        />
                    </div>

                    <div className="flex items-center justify-between p-4 bg-warning/20 rounded-xl border border-warning/10">
                        <div className="flex items-center gap-4">
                            <div className="bg-warning/10 p-2 rounded-lg text-warning">
                                <LockIcon className="w-5 h-5" />
                            </div>
                            <div>
                                <div className="text-foreground font-medium">Hide personal data from AI models</div>
                                <div className="text-xs text-muted-foreground">On: emails, Indian mobile numbers, PAN, Aadhaar and known names become placeholders before this workspace&apos;s text goes to an AI model, and come back in the result. If that fails, nothing is sent. Batch drafting is not available while this is on.</div>
                                {policy.aiMaskingEndsAt && <div className="text-xs text-warning">This add-on ends on {new Date(policy.aiMaskingEndsAt).toLocaleString()}. After that, personal data goes to AI models as written.</div>}
                            </div>
                        </div>
                        {policy.aiMaskingPurchased === true || policy.maskAiPersonalData === true ? (
                            <Toggle
                                label="Hide personal data from AI models"
                                checked={policy.maskAiPersonalData === true}
                                onChange={(val) => handleUpdate("maskAiPersonalData", val)}
                            />
                        ) : (
                            <a className="text-xs underline text-muted-foreground" href="https://craftmyfunnel.live/contact" target="_blank" rel="noreferrer">Paid add-on: ask us to add it</a>
                        )}
                    </div>
                </GlassCard>

                {/* Identity & Access */}
                <GlassCard className="p-6 space-y-6 col-span-full">
                    <div className="flex items-center gap-4 border-b border-border pb-4">
                        <div className="bg-warning/20 p-3 rounded-xl">
                            <LockIcon className="w-6 h-6 text-warning" />
                        </div>
                        <div>
                            <h3 className="text-lg font-bold text-foreground">Identity & Access</h3>
                            <p className="text-sm text-muted-foreground">Manage SAML/OIDC authentication and domain enforcement.</p>
                        </div>
                    </div>

                    <div className="flex items-center justify-between p-4 bg-warning/20 rounded-xl border border-warning/10">
                        <div className="flex items-center gap-4">
                            <div className="bg-warning/10 p-2 rounded-lg text-warning">
                                <ShieldCheck className="w-5 h-5" />
                            </div>
                            <div>
                                <div className="text-foreground font-medium">Single Sign-On (SSO)</div>
                                <div className="text-xs text-muted-foreground">Configure corporate identity providers for secure access.</div>
                            </div>
                        </div>
                        <Link
                            href="/settings/sso"
                            className="px-4 py-2 bg-warning/20 hover:bg-warning/30 text-warning rounded-lg text-xs font-bold transition-all border border-warning/20"
                        >
                            Configure SSO
                        </Link>
                    </div>
                </GlassCard>

                {/* Credits Link (Quick Access) */}
                <GlassCard className="p-6 space-y-4 col-span-1 border-primary/20 bg-primary/5">
                    <div className="flex items-center gap-3">
                        <div className="bg-primary/20 p-2 rounded-lg">
                            <Wallet className="w-5 h-5 text-primary" />
                        </div>
                        <h3 className="font-bold text-foreground text-sm">Credits</h3>
                    </div>
                    <p className="text-[10px] text-muted-foreground">See your credit balance and buy more credits.</p>
                    <Link
                        href="/settings/budgeting"
                        className="block text-center py-2 bg-primary hover:bg-primary text-primary-foreground text-xs font-bold rounded-lg transition-all"
                    >
                        View usage
                    </Link>
                </GlassCard>

                {/* CRM Integration Link */}
                <GlassCard className="p-6 space-y-4 col-span-1 border-success/20 bg-success/5">
                    <div className="flex items-center gap-3">
                        <div className="bg-success/20 p-2 rounded-lg">
                            <Database className="w-5 h-5 text-success" />
                        </div>
                        <h3 className="font-bold text-foreground text-sm">Data Pipelines</h3>
                    </div>
                    <p className="text-[10px] text-muted-foreground">Sync lead intelligence directly to HubSpot or Salesforce.</p>
                    <Link
                        href="/settings/crm"
                        className="block text-center py-2 bg-success hover:bg-success/80 text-primary-foreground text-xs font-bold rounded-lg transition-all"
                    >
                        Manage CRM
                    </Link>
                </GlassCard>

                {/* HITL Link */}
                <GlassCard className="p-6 space-y-4 col-span-1 border-primary/20 bg-primary/5">
                    <div className="flex items-center gap-3">
                        <div className="bg-primary/20 p-2 rounded-lg">
                            <Eye className="w-5 h-5 text-primary" />
                        </div>
                        <h3 className="font-bold text-foreground text-sm">Review AI actions</h3>
                    </div>
                    <p className="text-[10px] text-muted-foreground">Review AI decisions before they are executed.</p>
                    <Link
                        href="/inbox?tab=approvals"
                        className="block text-center py-2 bg-primary hover:bg-primary text-primary-foreground text-xs font-bold rounded-lg transition-all"
                    >
                        Open approvals
                    </Link>
                </GlassCard>

                {/* Guardrails Link */}
                <GlassCard className="p-6 space-y-4 col-span-1 border-destructive/20 bg-destructive/5">
                    <div className="flex items-center gap-3">
                        <div className="bg-destructive/20 p-2 rounded-lg">
                            <Shield className="w-5 h-5 text-destructive" />
                        </div>
                        <h3 className="font-bold text-foreground text-sm">Policy Engine</h3>
                    </div>
                    <p className="text-[10px] text-muted-foreground">Block unsafe keywords, PII, and custom regex patterns.</p>
                    <Link
                        href="/settings/guardrails"
                        className="block text-center py-2 bg-destructive hover:bg-destructive text-primary-foreground text-xs font-bold rounded-lg transition-all"
                    >
                        Configure Rules
                    </Link>
                </GlassCard>
            </div>

            <div className="flex justify-end gap-3 mt-8">
                <button
                    onClick={fetchPolicy}
                    className="px-6 py-2 bg-muted hover:bg-accent text-foreground rounded-xl transition-all border border-border"
                >
                    Discard
                </button>
                <button
                    data-write onClick={handleSave}
                    disabled={saving}
                    className="px-8 py-2 bg-primary hover:bg-primary disabled:bg-primary/30 text-primary-foreground font-bold rounded-xl transition-all shadow-lg shadow-primary/20"
                >
                    {saving ? "Saving..." : "Apply Governance Policy"}
                </button>
            </div>
        </div>
    );
}

function Toggle({ checked, onChange, label }: { checked: boolean, onChange: (val: boolean) => void, label?: string }) {
    return (
        <label className="relative inline-flex items-center cursor-pointer">
            <input
                type="checkbox"
                className="sr-only peer"
                aria-label={label}
                checked={checked}
                onChange={(e) => onChange(e.target.checked)}
            />
            <div className="w-11 h-6 bg-muted peer-focus-visible:ring-2 peer-focus-visible:ring-primary/60 peer-focus-visible:ring-offset-2 peer-focus-visible:ring-offset-background rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-border after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-card after:border-border after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-primary"></div>
        </label>
    );
}
