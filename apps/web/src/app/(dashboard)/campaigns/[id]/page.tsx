"use client";

import { use, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { toast } from "sonner";
import { handleNoSendingChannel } from "@/lib/campaigns/noSendingChannelToast";
import StatusBadge from "@/components/campaigns/StatusBadge";
import ActivityFeed from "@/components/shared/ActivityFeed";
import {
    getCampaign,
    updateCampaign,
    deleteCampaign,
    getCampaignAnalytics,
} from "@/lib/api/campaigns";
import { getBrowserApiUrl } from "@/lib/api/browserBase";
// import CampaignCharts from "@/components/campaigns/CampaignCharts"; // Replaced by AnalyticsTab
import AnalyticsTab from "@/components/campaigns/AnalyticsTab";
import ExecutionTimeline from "@/components/campaigns/ExecutionTimeline";
import { PolicyGuard } from "@/components/governance/PolicyGuard";
import { checkCampaignPolicy } from "@/lib/policyUtils";
import SequenceTab from "@/components/campaigns/sequence/SequenceTab";
import { ReplySubsequenceSettings } from "@/components/playbooks/ReplySubsequenceSettings";
import { CampaignWorkflowRail } from "@/components/campaigns/CampaignWorkflowRail";
import GovernanceLogTab from "@/components/campaigns/GovernanceLogTab";
import { CampaignApprovalGate } from "@/components/campaigns/CampaignApprovalGate";
import { CompanyResearchSetting } from "@/components/campaigns/CompanyResearchSetting";
import { CheckWebsitesButton } from "@/components/netjana/CheckWebsitesButton";
import { CAMPAIGN_TABS, tabFromQuery } from "@/lib/campaigns/campaignTabs";
import { confirmAction } from "@/components/ui/confirmAction";

// Removed unused Switch import

// const ThreeAnalytics = dynamic(() => import("@/components/campaigns/ThreeAnalytics"), {
//     ssr: false,
//     loading: () => <div className="h-[400px] w-full bg-card animate-pulse rounded-lg" />
// });

export default function CampaignDetailPage({
    params,
}: {
    params: Promise<{ id: string }>;
}) {
    const { id: campaignId } = use(params);
    const router = useRouter();
    const [campaign, setCampaign] = useState<any>(null);
    const [analytics, setAnalytics] = useState<any>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState("");
    const [isEditing, setIsEditing] = useState(false);
    const [editData, setEditData] = useState({
        name: "",
        description: "",
        targetCount: 0,
        draftGenerationMode: "REALTIME" as "REALTIME" | "BATCH",
    });
    const [activities, setActivities] = useState<any[]>([]);
    const searchParams = useSearchParams();
    const [activeTab, setActiveTab] = useState<string>(() => tabFromQuery(searchParams.get("tab")));
    const [is3DMode, setIs3DMode] = useState(false);
    const [attachments, setAttachments] = useState<any[]>([]);
    const [uploadingAttachment, setUploadingAttachment] = useState(false);
    const [starting, setStarting] = useState(false);

    useEffect(() => {
        loadCampaign();
        loadAnalytics();
        loadActivities();
        loadAttachments();
    }, [campaignId]);

    const loadAttachments = async () => {
        if (!campaignId || campaignId === "undefined") return;
        try {
            const res = await fetch(getBrowserApiUrl(`/campaigns/${campaignId}/attachments`));
            if (!res.ok) return;
            const data = await res.json();
            setAttachments(data.attachments || []);
        } catch (err) {
            console.error("Failed to load attachments:", err);
        }
    };

    const handleAttachmentUpload = async (file: File) => {
        const ALLOWED = new Set([
            "application/pdf",
            "application/vnd.ms-powerpoint",
            "application/vnd.openxmlformats-officedocument.presentationml.presentation",
            "application/vnd.openxmlformats-officedocument.presentationml.slideshow",
        ]);
        if (!ALLOWED.has(file.type)) {
            toast.error("Only PDF or PowerPoint files are allowed");
            return;
        }
        if (file.size > 10 * 1024 * 1024) {
            toast.error("Attachment must be 10MB or smaller");
            return;
        }

        setUploadingAttachment(true);
        try {
            const content = await new Promise<string>((resolve, reject) => {
                const reader = new FileReader();
                reader.onload = () => resolve((reader.result as string).split(",")[1] || "");
                reader.onerror = reject;
                reader.readAsDataURL(file);
            });

            const res = await fetch(getBrowserApiUrl(`/campaigns/${campaignId}/attachments`), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ filename: file.name, mimeType: file.type, content }),
            });
            if (!res.ok) {
                const data = await res.json().catch(() => ({}));
                throw new Error(data.error || "Upload failed");
            }
            toast.success("Attachment added — it will be included on every email sent from this campaign");
            loadAttachments();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to upload attachment");
        } finally {
            setUploadingAttachment(false);
        }
    };

    const handleAttachmentDelete = async (attachmentId: string) => {
        try {
            const res = await fetch(
                getBrowserApiUrl(`/campaigns/${campaignId}/attachments?attachmentId=${attachmentId}`),
                { method: "DELETE" }
            );
            if (!res.ok) throw new Error("Failed to remove attachment");
            loadAttachments();
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to remove attachment");
        }
    };

    const loadCampaign = async () => {
        if (!campaignId || campaignId === "undefined") {
            setError("Invalid campaign ID.");
            setLoading(false);
            return;
        }
        try {
            const data = await getCampaign(campaignId);
            setCampaign(data);
            setEditData({
                name: data.name,
                description: data.description || "",
                targetCount: data.targetCount,
                draftGenerationMode: data.draftGenerationMode === "BATCH" ? "BATCH" : "REALTIME",
            });
        } catch (err) {
            setError(err instanceof Error ? err.message : "Failed to load campaign");
        } finally {
            setLoading(false);
        }
    };

    const loadAnalytics = async () => {
        if (!campaignId || campaignId === "undefined") return;
        try {
            const data = await getCampaignAnalytics(campaignId);
            setAnalytics(data);
        } catch (err) {
            console.error("Failed to load analytics:", err);
        }
    };

    const loadActivities = async () => {
        if (!campaignId || campaignId === "undefined") return;
        try {
            const res = await fetch(getBrowserApiUrl(`/campaigns/${campaignId}/activity`));
            if (!res.ok) return;
            const data = await res.json();
            if (data?.success) {
                setActivities(data.activities);
            }
        } catch (err) {
            console.error("Failed to load activities:", err);
        }
    };

    // Pure status transition (pause / resume / complete). Resuming does NOT
    // re-trigger sending - only handleStart() starts outreach - so a paused-then-
    // resumed campaign can't re-draft or re-enrol leads it already contacted.
    const handleStatusChange = async (newStatus: string) => {
        try {
            await updateCampaign(campaignId, { status: newStatus });
            loadCampaign();
            loadAnalytics();
            loadActivities(); // Refresh activity log
        } catch (err) {
            toast.error("Failed to update status");
        }
    };

    // Single guarded "start outreach" action (roadmap 2.12 / B-12). Routes through
    // POST /start, which enrols the saved sequence if there is one, otherwise
    // has the API worker write one email per lead. Unlike the old Activate, it
    // marks the campaign active only when the start actually succeeds and surfaces
    // any failure as a toast instead of a swallowed console.warn.
    const handleStart = async () => {
        const confirmed = await confirmAction(
            "Start outreach for this campaign? If it has a saved sequence, its assigned leads are enrolled and sending begins on schedule; otherwise AI writes one email per lead (up to 4 credits each, or 7 if your team has every AI message checked), which waits in Approvals unless your team turned message approval off. This starts real outbound - there is no undo.",
            "Start outreach"
        );
        if (!confirmed) return;

        setStarting(true);
        try {
            const res = await fetch(`/api/campaigns/${campaignId}/start`, { method: "POST" });
            const data = await res.json().catch(() => ({}));
            if (!res.ok) {
                if (handleNoSendingChannel(data)) return;
                toast.error(data.error || "Failed to start campaign");
                return;
            }
            if (data.status === "pending_approval") {
                toast.info(data.message || "Approval requested - start this campaign again once it is approved");
                return;
            }
            if (data.mode === "sequence") {
                if (data.enrolled > 0) {
                    toast.success(
                        `Campaign started - enrolled ${data.enrolled} lead${data.enrolled === 1 ? "" : "s"}` +
                            (data.alreadyEnrolled > 0 ? ` (${data.alreadyEnrolled} already enrolled)` : "")
                    );
                } else if (data.candidates === 0) {
                    toast.info(data.message || "Campaign activated, but no leads are assigned yet");
                } else {
                    toast.info("Campaign started - all assigned leads were already enrolled");
                }
            } else if (data.leads === 0) {
                toast.info("Campaign started - every assigned lead already has an email from it");
            } else {
                toast.success(
                    `Campaign started - AI is writing to ${data.leads} lead${data.leads === 1 ? "" : "s"}. Emails that need your yes show up in Approvals.`
                );
            }
        } catch (err) {
            toast.error(err instanceof Error ? err.message : "Failed to start campaign");
        } finally {
            setStarting(false);
            loadCampaign();
            loadAnalytics();
            loadActivities();
        }
    };

    const handleSaveEdit = async () => {
        try {
            // The server only accepts a draft-generation change while the campaign is still a draft.
            const { draftGenerationMode, ...rest } = editData;
            await updateCampaign(campaignId, campaign.status === "draft" ? { ...rest, draftGenerationMode } : rest);
            setIsEditing(false);
            loadCampaign();
            loadActivities();
        } catch (err) {
            toast.error("Failed to update campaign");
        }
    };

    const handleDelete = async () => {
        if (!await confirmAction("Are you sure you want to delete this campaign?", "Delete")) return;

        try {
            await deleteCampaign(campaignId);
            router.push("/campaigns");
        } catch (err) {
            toast.error("Failed to delete campaign");
        }
    };

    if (loading) {
        return (
            <div className="min-h-screen flex items-center justify-center">
                <div className="text-center">
                    <div className="inline-block animate-spin rounded-full h-8 w-8 border-b-2 border-primary/30"></div>
                    <p className="mt-2 text-muted-foreground">Loading campaign...</p>
                </div>
            </div>
        );
    }

    if (error || !campaign) {
        return (
            <div className="min-h-screen flex items-center justify-center">
                <div className="text-center">
                    <p className="text-destructive mb-4">{error || "Campaign not found"}</p>
                    <button
                        onClick={() => router.push("/campaigns")}
                        className="text-primary hover:text-primary"
                    >
                        Back to campaigns
                    </button>
                </div>
            </div>
        );
    }

    return (
        <div className="min-h-screen text-foreground">
            <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
                <div className="mb-6">
                    <button
                        onClick={() => router.push("/campaigns")}
                        className="text-primary hover:text-primary mb-4 flex items-center gap-1 text-sm font-semibold transition-colors"
                    >
                        ← Back to campaigns
                    </button>

                    <div className="flex justify-between items-start">
                        <div className="flex-1">
                            {isEditing ? (
                                <div className="space-y-3 max-w-xl">
                                    <input
                                        type="text"
                                        title="Campaign name"
                                        placeholder="Campaign name"
                                        value={editData.name}
                                        onChange={(e) =>
                                            setEditData({ ...editData, name: e.target.value })
                                        }
                                        className="text-3xl font-bold w-full px-3 py-2 bg-muted border border-border rounded-lg text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
                                    />
                                    <textarea
                                        title="Campaign description"
                                        placeholder="Campaign description"
                                        value={editData.description}
                                        onChange={(e) =>
                                            setEditData({ ...editData, description: e.target.value })
                                        }
                                        className="w-full px-3 py-2 bg-muted border border-border rounded-lg text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
                                        rows={2}
                                    />
                                    <input
                                        type="number"
                                        title="Target lead count"
                                        placeholder="Target count"
                                        value={editData.targetCount}
                                        onChange={(e) =>
                                            setEditData({
                                                ...editData,
                                                targetCount: parseInt(e.target.value) || 0,
                                            })
                                        }
                                        className="w-32 px-3 py-2 bg-muted border border-border rounded-lg text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40"
                                    />
                                    <select
                                        title="Draft generation"
                                        value={editData.draftGenerationMode}
                                        disabled={campaign.status !== "draft"}
                                        onChange={(e) =>
                                            setEditData({ ...editData, draftGenerationMode: e.target.value as "REALTIME" | "BATCH" })
                                        }
                                        className="block w-64 px-3 py-2 bg-muted border border-border rounded-lg text-foreground focus:outline-none focus:ring-2 focus:ring-primary/40 disabled:opacity-60"
                                    >
                                        <option value="REALTIME">Draft generation: Instant</option>
                                        <option value="BATCH">Draft generation: Batch (cheaper, slower)</option>
                                    </select>
                                    <div className="space-x-2">
                                        <button
                                            data-write
                                            onClick={handleSaveEdit}
                                            className="bg-primary text-primary-foreground px-4 py-2 rounded-lg hover:bg-primary/90 transition"
                                        >
                                            Save
                                        </button>
                                        <button
                                            onClick={() => setIsEditing(false)}
                                            className="bg-muted text-foreground px-4 py-2 rounded-lg hover:bg-accent transition"
                                        >
                                            Cancel
                                        </button>
                                    </div>
                                </div>
                            ) : (
                                <>
                                    <h1 className="text-3xl font-bold text-foreground">
                                        {campaign.name}
                                    </h1>
                                    {campaign.description && (
                                        <p className="mt-2 text-muted-foreground">{campaign.description}</p>
                                    )}
                                    {campaign.draftGenerationMode === "BATCH" && (
                                        <p className="mt-2 text-sm text-muted-foreground">
                                            Batch drafts:{" "}
                                            {campaign.draftBatch
                                                ? `${campaign.draftBatch.status} (${campaign.draftBatch.itemCount} leads)`
                                                : "not submitted yet"}
                                        </p>
                                    )}
                                </>
                            )}
                        </div>
                        <div className="ml-4 flex items-center gap-2">
                            {campaign.sourcePipelineStage && (
                                <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-mono font-medium bg-warning/10 text-warning">
                                    Recovery: {campaign.sourcePipelineStage}
                                </span>
                            )}
                            <StatusBadge status={campaign.status} />
                        </div>
                    </div>
                </div>

                {/* Tabs */}
                <div className="border-b border-border mb-6">
                    <nav className="-mb-px flex space-x-8">
                        {CAMPAIGN_TABS.map((tab) => (
                            <button
                                key={tab}
                                onClick={() => setActiveTab(tab)}
                                className={`
                                    whitespace-nowrap pb-4 px-1 border-b-2 font-medium text-sm capitalize transition-colors
                                    ${activeTab === tab
                                        ? "border-primary/30 text-primary"
                                        : "border-transparent text-muted-foreground hover:text-foreground hover:border-border"
                                    }
                                `}
                            >
                                {tab}
                            </button>
                        ))}
                    </nav>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
                    {/* OVERVIEW TAB */}
                    {activeTab === "overview" && (
                        <>
                            <div className="lg:col-span-2 space-y-6">
                                <CampaignWorkflowRail campaignId={campaignId} />
                                {campaign.aiConfig?.dripPlaybook?.kind && <ReplySubsequenceSettings campaignId={campaignId} />}
                                <CampaignApprovalGate campaignId={campaignId} />
                                <CompanyResearchSetting campaignId={campaignId} enabled={campaign.aiConfig?.companyResearch === true} leadCount={Array.isArray(campaign.leads) ? campaign.leads.length : campaign.targetCount || 0} />
                                <div className="rounded-lg border bg-card text-card-foreground shadow-sm p-6">
                                    <h2 className="text-xl font-semibold mb-4 text-foreground">Campaign Actions</h2>
                                    <div className="flex flex-wrap gap-2">
                                        {campaign.icpId ? <CheckWebsitesButton campaignId={campaignId} onDone={loadCampaign} /> : null}
                                        {!isEditing && (
                                            <button
                                                data-write
                                                onClick={() => setIsEditing(true)}
                                                className="bg-muted text-foreground px-4 py-2 rounded-lg hover:bg-accent transition"
                                            >
                                                Edit Campaign
                                            </button>
                                        )}
                                        {campaign.status === "draft" && (
                                            <PolicyGuard
                                                restriction={checkCampaignPolicy(campaign) ? "blocked" : "none"}
                                                reason={checkCampaignPolicy(campaign)}
                                                enabled={true}
                                            >
                                                <button
                                                    data-write
                                                    onClick={handleStart}
                                                    disabled={starting || !!checkCampaignPolicy(campaign)}
                                                    className={`px-4 py-2 rounded-lg text-primary-foreground transition ${checkCampaignPolicy(campaign) || starting
                                                        ? "bg-secondary cursor-not-allowed opacity-50"
                                                        : "bg-success hover:bg-success/90"
                                                        }`}
                                                >
                                                    {starting ? "Starting…" : "Activate"}
                                                </button>
                                            </PolicyGuard>
                                        )}
                                        {campaign.status === "active" && (
                                            <button
                                                data-write
                                                onClick={() => handleStatusChange("paused")}
                                                className="bg-warning text-primary-foreground px-4 py-2 rounded-lg hover:bg-warning/90 transition"
                                            >
                                                Pause
                                            </button>
                                        )}
                                        {campaign.status === "paused" && (
                                            <PolicyGuard restriction="none">
                                                <button
                                                    data-write
                                                    onClick={() => handleStatusChange("active")}
                                                    className="bg-success text-primary-foreground px-4 py-2 rounded-lg hover:bg-success/90 transition"
                                                >
                                                    Resume
                                                </button>
                                            </PolicyGuard>
                                        )}
                                        {campaign.status !== "completed" && (
                                            <button
                                                data-write
                                                onClick={() => handleStatusChange("completed")}
                                                className="bg-primary text-primary-foreground px-4 py-2 rounded-lg hover:bg-primary/90 transition"
                                            >
                                                Mark Complete
                                            </button>
                                        )}
                                        <button
                                            data-write
                                            onClick={handleDelete}
                                            className="bg-chart-4 text-primary-foreground px-4 py-2 rounded-lg hover:bg-chart-4/90 transition"
                                        >
                                            Delete Campaign
                                        </button>
                                        <button
                                            onClick={() => router.push(`/leads/import?campaignId=${campaignId}`)}
                                            className="bg-primary text-primary-foreground px-4 py-2 rounded-lg hover:bg-primary/90 transition"
                                        >
                                            Import Leads
                                        </button>
                                    </div>
                                </div>

                                <div className="rounded-lg border bg-card text-card-foreground shadow-sm p-6">
                                    <h2 className="text-xl font-semibold mb-1 text-foreground">Email Attachments</h2>
                                    <p className="text-sm text-muted-foreground mb-4">
                                        PDF or PowerPoint files attached here are sent with every email from this campaign.
                                    </p>
                                    <div className="space-y-2 mb-4">
                                        {attachments.length === 0 ? (
                                            <p className="text-sm text-muted-foreground">No attachments yet.</p>
                                        ) : (
                                            attachments.map((a) => (
                                                <div
                                                    key={a.id}
                                                    className="flex items-center justify-between rounded-lg border border-border bg-muted px-3 py-2"
                                                >
                                                    <div className="min-w-0">
                                                        <p className="text-sm font-medium text-foreground truncate">{a.filename}</p>
                                                        <p className="text-xs text-muted-foreground">
                                                            {(a.sizeBytes / 1024).toFixed(0)} KB
                                                        </p>
                                                    </div>
                                                    <button
                                                        data-write
                                                        onClick={() => handleAttachmentDelete(a.id)}
                                                        className="text-chart-4 hover:text-chart-4 text-sm font-medium ml-3 shrink-0"
                                                    >
                                                        Remove
                                                    </button>
                                                </div>
                                            ))
                                        )}
                                    </div>
                                    <label className="inline-flex items-center gap-2 bg-muted text-foreground px-4 py-2 rounded-lg hover:bg-accent transition cursor-pointer text-sm font-medium">
                                        {uploadingAttachment ? "Uploading..." : "Add PDF/PPT attachment"}
                                        <input
                                            type="file"
                                            accept=".pdf,.ppt,.pptx"
                                            className="hidden"
                                            disabled={uploadingAttachment}
                                            onChange={(e) => {
                                                const file = e.target.files?.[0];
                                                if (file) handleAttachmentUpload(file);
                                                e.target.value = "";
                                            }}
                                        />
                                    </label>
                                </div>
                            </div>

                            <div className="space-y-6">
                                <div className="rounded-lg border bg-card text-card-foreground shadow-sm p-6">
                                    <h2 className="text-xl font-semibold mb-4 text-foreground">Stats</h2>
                                    <div className="space-y-3">
                                        <div>
                                            <p className="text-sm text-muted-foreground">Total Leads</p>
                                            <p className="text-2xl font-bold text-foreground">
                                                {Object.values<number>(analytics?.leadsByStatus ?? {}).reduce((a, b) => a + b, 0)}
                                            </p>
                                        </div>
                                        <div>
                                            <p className="text-sm text-muted-foreground">Target</p>
                                            <p className="text-2xl font-bold text-foreground">{campaign.targetCount}</p>
                                        </div>
                                        <div>
                                            <p className="text-sm text-muted-foreground">Completed</p>
                                            <p className="text-2xl font-bold text-foreground">
                                                {Math.min(campaign.completedCount, analytics?.totalLeads || campaign.targetCount || campaign.completedCount)}
                                            </p>
                                        </div>
                                        <div>
                                            <p className="text-sm text-muted-foreground">Completion Rate</p>
                                            <p className="text-2xl font-bold text-foreground">
                                                {analytics?.completionRate || 0}%
                                            </p>
                                        </div>
                                    </div>
                                </div>

                                {analytics?.leadsByStatus && (
                                    <div className="rounded-lg border bg-card text-card-foreground shadow-sm p-6">
                                        <h2 className="text-xl font-semibold mb-4 text-foreground">Leads by Status</h2>
                                        <div className="space-y-2">
                                            {Object.entries(analytics.leadsByStatus).map(
                                                ([status, count]: [string, any]) => (
                                                    <div key={status} className="flex justify-between border-b border-border pb-1">
                                                        <span className="text-sm capitalize text-muted-foreground">{status}</span>
                                                        <span className="text-sm font-semibold text-foreground">{count}</span>
                                                    </div>
                                                )
                                            )}
                                        </div>
                                    </div>
                                )}
                            </div>
                        </>
                    )}

                    {/* LEADS TAB */}
                    {activeTab === "leads" && (
                        <div className="lg:col-span-3 rounded-lg border bg-card text-card-foreground shadow-sm p-6">
                            <h2 className="text-xl font-semibold mb-4 text-foreground">Leads</h2>
                            {campaign.leads && campaign.leads.length > 0 ? (
                                <div className="overflow-x-auto">
                                    <table className="min-w-full divide-y divide-border">
                                        <thead>
                                            <tr>
                                                <th className="px-4 py-2 text-left text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                                                    Name
                                                </th>
                                                <th className="px-4 py-2 text-left text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                                                    Email
                                                </th>
                                                <th className="px-4 py-2 text-left text-xs font-semibold text-muted-foreground uppercase tracking-wider">
                                                    Status
                                                </th>
                                            </tr>
                                        </thead>
                                        <tbody className="divide-y divide-border">
                                            {campaign.leads.map((lead: any) => (
                                                <tr key={lead.id} className="hover:bg-muted transition-colors">
                                                    <td className="px-4 py-2.5 text-sm text-foreground">
                                                        {lead.fullName || "—"}
                                                    </td>
                                                    <td className="px-4 py-2.5 text-sm text-foreground">
                                                        {lead.email || "—"}
                                                    </td>
                                                    <td className="px-4 py-2.5 text-sm">
                                                        <span className="inline-flex items-center px-2 py-0.5 rounded text-xs font-mono font-medium bg-primary/10 text-primary">
                                                            {lead.status}
                                                        </span>
                                                    </td>
                                                </tr>
                                            ))}
                                        </tbody>
                                    </table>
                                </div>
                            ) : (
                                <div className="text-center py-8">
                                    <p className="text-muted-foreground mb-4">No leads assigned yet.</p>
                                    <button
                                        onClick={() => router.push(`/leads/import?campaignId=${campaignId}`)}
                                        className="bg-primary text-primary-foreground px-4 py-2 rounded-lg hover:bg-primary/90 text-sm font-semibold transition"
                                    >
                                        Import Leads via CSV
                                    </button>
                                </div>
                            )}
                        </div>
                    )}

                    {/* SEQUENCE TAB */}
                    {activeTab === "sequence" && (
                        <div className="lg:col-span-3">
                            <SequenceTab campaignId={campaignId} />
                        </div>
                    )}

                    {/* ACTIVITY TAB */}
                    {activeTab === "activity" && (
                        <div className="lg:col-span-3">
                            <ActivityFeed
                                items={activities}
                                title="Recent Campaign Activity"
                                emptyMessage="No activity logs for this campaign yet."
                            />
                        </div>
                    )}

                    {/* GOVERNANCE TAB */}
                    {activeTab === "governance" && (
                        <div className="lg:col-span-3">
                            <GovernanceLogTab campaignId={campaignId} />
                        </div>
                    )}

                    {/* TIMELINE TAB */}
                    {activeTab === "timeline" && (
                        <div className="lg:col-span-3 rounded-lg border bg-card text-card-foreground shadow-sm p-6">
                            <h2 className="text-xl font-semibold mb-6 text-foreground">Execution Timeline</h2>
                            <ExecutionTimeline campaignId={campaignId} />
                        </div>
                    )}

                    {/* ANALYTICS TAB */}
                    {activeTab === "analytics" && (
                        <div className="lg:col-span-3">
                            <div className="flex items-center justify-end mb-4 gap-3 bg-muted p-3 rounded-lg border border-border">
                                <span className={`text-sm font-medium ${!is3DMode ? "text-primary" : "text-muted-foreground"}`}>2D Charts</span>
                                <button
                                    onClick={() => setIs3DMode(!is3DMode)}
                                    aria-label={is3DMode ? "Switch to 2D charts" : "Switch to 3D immersive view"}
                                    className={`relative w-14 h-7 rounded-full p-1 transition-colors duration-300 focus:outline-none focus:ring-2 focus:ring-offset-2 focus:ring-primary/40 ${is3DMode ? "bg-primary" : "bg-muted"}`}
                                >
                                    <span className={`block w-5 h-5 rounded-full bg-card shadow-md transform transition-transform duration-300 ${is3DMode ? "translate-x-7" : "translate-x-0"}`} />
                                </button>
                                <span className={`text-sm font-medium ${is3DMode ? "text-primary shimmer-text" : "text-muted-foreground"}`}>3D Immersive</span>
                            </div>

                            {analytics ? (
                                <div>
                                    <AnalyticsTab data={analytics} />
                                </div>
                            ) : (
                                <div className="flex h-[400px] items-center justify-center">
                                    <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary/30"></div>
                                </div>
                            )}
                        </div>
                    )}
                </div>
            </div>
        </div >
    );
}
