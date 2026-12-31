"use client";

import { useDialogA11y } from "@/hooks/useDialogA11y";
import { useEffect, useState } from "react";
import { getBrowserApiUrl } from "@/lib/api/browserBase";
import InboxPlacementCard from "@/components/mailboxes/InboxPlacementCard";
import { confirmAction } from "@/components/ui/confirmAction";

interface ConnectedMailboxMetadata {
    gmailWatchExpirationAt?: string | null;
    gmailWatchRegisteredAt?: string | null;
    lastWatchError?: string | null;
    lastSyncError?: string | null;
    lastSyncErrorAt?: string | null;
}

interface ResendDomainSummary {
    domain: string;
    status: "VERIFIED" | "MISSING" | "UNKNOWN";
    lastCheckedAt: string | null;
    failureReason: string | null;
}

interface ResendDomainCheckResult {
    domain: string;
    status: "VERIFIED" | "MISSING";
    resendStatus: string;
    checkedAt: string;
    openTracking: boolean;
    clickTracking: boolean;
    records: Record<"mx" | "spf" | "dmarc" | "dkim", { status: "VERIFIED" | "MISSING"; host: string; values: string[]; type?: string }>;
    missing: string[];
}

interface ConnectedMailbox {
    id: string;
    email: string;
    displayName: string | null;
    provider?: string;
    status: string;
    dailyLimit: number;
    sentToday: number;
    minDelaySeconds?: number;
    lastSentAt: string | null;
    isWarmingUp: boolean;
    assignedUserId?: string | null;
    warmupDay?: number;
    warmupTargetDays?: number;
    warmupActivity?: { holdReason: string | null; realSendsOnly: boolean };
    bounceCount?: number;
    replyCount?: number;
    openCount?: number;
    clickCount?: number;
    lastSyncAt?: string | null;
    historyId?: string | null;
    tokenExpiresAt?: string | null;
    metadata?: ConnectedMailboxMetadata | null;
}

const warmupHoldLabels: Record<string, string> = {
    low_volume: "Held because of low volume",
    bounces: "Held because of bounces",
    complaints: "Held because of complaints",
    awaiting_health: "Waiting for a healthy reputation check",
};

export default function MailboxesSettingsPage() {
    const [mailboxes, setMailboxes] = useState<ConnectedMailbox[]>([]);
    const [loading, setLoading] = useState(true);
    const [connecting, setConnecting] = useState(false);
    const [error, setError] = useState("");
    const [success, setSuccess] = useState("");
    const [defaultSender, setDefaultSender] = useState<{ mailboxId: string | null; choices: Array<{ id: string; email: string }>; canEdit: boolean } | null>(null);
    const [savingDefault, setSavingDefault] = useState(false);

    // Edit Controls Modal State
    const [editingMailbox, setEditingMailbox] = useState<ConnectedMailbox | null>(null);
    const controlsDialogRef = useDialogA11y<HTMLDivElement>(editingMailbox !== null, () => setEditingMailbox(null));
    const [editDailyLimit, setEditDailyLimit] = useState(50);
    const [editMinDelay, setEditMinDelay] = useState(180);
    const [editDisplayName, setEditDisplayName] = useState("");
    const [editWarmingUp, setEditWarmingUp] = useState(true);
    const [editStatus, setEditStatus] = useState("CONNECTED");
    const [editAssignedUserId, setEditAssignedUserId] = useState("");
    const [savingControls, setSavingControls] = useState(false);
    const [teamMembers, setTeamMembers] = useState<{ userId: string; email: string | null; name: string | null }[]>([]);

    // Custom SMTP Modal State
    const [showSmtpModal, setShowSmtpModal] = useState(false);
    const smtpDialogRef = useDialogA11y<HTMLDivElement>(showSmtpModal, () => setShowSmtpModal(false));
    const [smtpHost, setSmtpHost] = useState("");
    const [smtpPort, setSmtpPort] = useState("587");
    const [smtpSecure, setSmtpSecure] = useState(false);
    const [smtpUser, setSmtpUser] = useState("");
    const [smtpPassword, setSmtpPassword] = useState("");
    const [smtpFromName, setSmtpFromName] = useState("");
    const [smtpEmail, setSmtpEmail] = useState("");
    const [smtpDkimSelector, setSmtpDkimSelector] = useState("");
    const [smtpTestRecipient, setSmtpTestRecipient] = useState("");
    const [smtpTesting, setSmtpTesting] = useState(false);
    const [smtpTestResult, setSmtpTestResult] = useState("");
    const [smtpSaving, setSmtpSaving] = useState(false);

    // Resend Modal State
    const [showResendModal, setShowResendModal] = useState(false);
    const [resendApiKey, setResendApiKey] = useState("");
    const [resendCloudflareZoneId, setResendCloudflareZoneId] = useState("");
    const [resendCloudflareToken, setResendCloudflareToken] = useState("");
    const [resendConnectError, setResendConnectError] = useState("");
    const resendDialogRef = useDialogA11y<HTMLDivElement>(showResendModal, () => {
        setResendCloudflareToken("");
        setResendConnectError("");
        setShowResendModal(false);
    });
    const [resendFromName, setResendFromName] = useState("");
    const [resendEmail, setResendEmail] = useState("");
    const [resendInboundDomain, setResendInboundDomain] = useState("");
    const [resendWebhookSecret, setResendWebhookSecret] = useState("");
    const [resendShowReplyCapture, setResendShowReplyCapture] = useState(false);
    const [resendTestRecipient, setResendTestRecipient] = useState("");
    const [resendTesting, setResendTesting] = useState(false);
    const [resendTestResult, setResendTestResult] = useState("");
    const [resendSaving, setResendSaving] = useState(false);

    // Sending Domains (Resend) State
    const [resendDomains, setResendDomains] = useState<ResendDomainSummary[]>([]);
    const [domainsLoading, setDomainsLoading] = useState(false);
    const [newDomainInput, setNewDomainInput] = useState("");
    const [domainActionBusy, setDomainActionBusy] = useState<string | null>(null);
    const [domainCheckResults, setDomainCheckResults] = useState<Record<string, ResendDomainCheckResult>>({});
    const [domainActionError, setDomainActionError] = useState("");

    useEffect(() => {
        const params = new URLSearchParams(window.location.search);
        if (params.get("connected") === "true" || params.get("googleMailbox") === "connected") {
            const provider = params.get("provider") || "Mailbox";
            setSuccess(`${provider} connected successfully!`);
            window.history.replaceState({}, "", "/settings/mailboxes");
        }
        if (params.get("error")) {
            setError(`Mailbox connection failed: ${params.get("error")}`);
            window.history.replaceState({}, "", "/settings/mailboxes");
        }
        loadMailboxes();
        loadTeamMembers();
        loadResendDomains();
    }, []);

    const loadMailboxes = async () => {
        setLoading(true);
        try {
            const res = await fetch(getBrowserApiUrl("/mailboxes"));
            const data = await res.json();
            setMailboxes(data.mailboxes || []);
            const response = await fetch(getBrowserApiUrl("/settings/default-sender"));
            if (response.ok) setDefaultSender(await response.json());
        } catch {
            setError("Failed to load connected mailboxes.");
        } finally {
            setLoading(false);
        }
    };

    async function saveDefaultSender(mailboxId: string | null) {
        setSavingDefault(true);
        try {
            const response = await fetch(getBrowserApiUrl("/settings/default-sender"), {
                method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ mailboxId }),
            });
            if (!response.ok) throw new Error("Could not update the default sender.");
            setDefaultSender((current) => current ? { ...current, mailboxId } : current);
        } catch {
            setError("Could not update the default sender.");
        } finally {
            setSavingDefault(false);
        }
    }

    const loadTeamMembers = async () => {
        try {
            const res = await fetch(getBrowserApiUrl("/team/members"));
            const data = await res.json();
            if (data.success) {
                setTeamMembers(
                    (data.data || [])
                        .filter((member: any) => member.userId)
                        .map((member: any) => ({
                            userId: member.userId as string,
                            email: member.email as string | null,
                            name: member.user?.name || null,
                        }))
                );
            }
        } catch {
            // Non-fatal — the "Assigned rep" picker just falls back to "Unassigned only".
        }
    };

    const loadResendDomains = async () => {
        setDomainsLoading(true);
        try {
            const res = await fetch(getBrowserApiUrl("/integrations/resend/domain-checks"));
            const data = await res.json();
            setResendDomains(data.domains || []);
        } catch {
            // Non-fatal — the Sending Domains panel just shows an empty list.
        } finally {
            setDomainsLoading(false);
        }
    };

    const checkOrAddResendDomain = async (domain: string) => {
        if (!domain.trim()) return;
        setDomainActionError("");
        setDomainActionBusy(domain);
        try {
            const res = await fetch(getBrowserApiUrl("/integrations/resend/domain-checks"), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ domain }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || "Unable to check this domain with Resend.");
            setDomainCheckResults((prev) => ({ ...prev, [data.result.domain]: data.result }));
            setNewDomainInput("");
            await loadResendDomains();
        } catch (err: any) {
            setDomainActionError(err?.message || "Unable to check this domain with Resend.");
        } finally {
            setDomainActionBusy(null);
        }
    };

    const toggleResendDomainTracking = async (domain: string, patch: { openTracking?: boolean; clickTracking?: boolean }) => {
        setDomainActionError("");
        setDomainActionBusy(domain);
        try {
            const res = await fetch(getBrowserApiUrl("/integrations/resend/domain-checks"), {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ domain, ...patch }),
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || "Unable to update this domain's tracking settings.");
            setDomainCheckResults((prev) => ({
                ...prev,
                [domain]: { ...prev[domain], ...data.result },
            }));
        } catch (err: any) {
            setDomainActionError(err?.message || "Unable to update this domain's tracking settings.");
        } finally {
            setDomainActionBusy(null);
        }
    };

    const removeResendDomain = async (domain: string) => {
        if (!await confirmAction(`Remove ${domain} from Resend? Mail can no longer be sent from this domain until it's re-added.`, "Remove")) return;
        setDomainActionError("");
        setDomainActionBusy(domain);
        try {
            const res = await fetch(getBrowserApiUrl(`/integrations/resend/domain-checks?domain=${encodeURIComponent(domain)}`), {
                method: "DELETE",
            });
            const data = await res.json();
            if (!res.ok) throw new Error(data.error || "Unable to remove this domain from Resend.");
            setDomainCheckResults((prev) => {
                const next = { ...prev };
                delete next[domain];
                return next;
            });
            await loadResendDomains();
        } catch (err: any) {
            setDomainActionError(err?.message || "Unable to remove this domain from Resend.");
        } finally {
            setDomainActionBusy(null);
        }
    };

    const connectGmail = async () => {
        setConnecting(true);
        try {
            const res = await fetch(getBrowserApiUrl("/mailboxes"), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ nextPath: "/settings/mailboxes" }),
            });
            const data = await res.json();
            if (data.authUrl) {
                window.location.href = data.authUrl;
            } else {
                setError(data.error || "Failed to start Gmail connection.");
            }
        } catch {
            setError("Failed to start Gmail connection.");
        } finally {
            setConnecting(false);
        }
    };

    const connectMicrosoft = () => {
        window.location.href = "/api/integrations/microsoft/oauth/start";
    };

    const handleTestSmtp = async () => {
        if (!smtpHost || !smtpPort || !smtpUser || !smtpPassword || !smtpEmail || !smtpTestRecipient) {
            setSmtpTestResult("Please fill in all SMTP fields and test recipient email.");
            return;
        }
        setSmtpTesting(true);
        setSmtpTestResult("");
        try {
            const res = await fetch("/api/integrations/smtp/test", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    host: smtpHost,
                    port: Number(smtpPort),
                    secure: smtpSecure,
                    user: smtpUser,
                    password: smtpPassword,
                    fromName: smtpFromName,
                    email: smtpEmail,
                    recipientEmail: smtpTestRecipient,
                }),
            });
            const data = await res.json();
            if (res.ok && data.success) {
                setSmtpTestResult("✓ Test email sent successfully! Message-ID: " + data.messageId);
            } else {
                setSmtpTestResult("❌ Verification failed: " + (data.error || "Unknown SMTP error"));
            }
        } catch (err: any) {
            setSmtpTestResult("❌ Network error: " + (err?.message || "Failed to contact server"));
        } finally {
            setSmtpTesting(false);
        }
    };

    const handleSaveSmtp = async (e: React.FormEvent) => {
        e.preventDefault();
        setSmtpSaving(true);
        setError("");
        try {
            const res = await fetch("/api/integrations/smtp/connect", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    host: smtpHost,
                    port: Number(smtpPort),
                    secure: smtpSecure,
                    user: smtpUser,
                    password: smtpPassword,
                    fromName: smtpFromName,
                    email: smtpEmail,
                    dkimSelector: smtpDkimSelector.trim() || undefined,
                }),
            });
            const data = await res.json();
            if (res.ok && data.success) {
                setSuccess(`Custom SMTP Mailbox (${data.email}) connected successfully!`);
                setShowSmtpModal(false);
                loadMailboxes();
            } else {
                setError(data.error || "Failed to connect SMTP mailbox.");
            }
        } catch {
            setError("Failed to connect SMTP mailbox.");
        } finally {
            setSmtpSaving(false);
        }
    };

    const handleTestResend = async () => {
        if (!resendApiKey || !resendEmail || !resendTestRecipient) {
            setResendTestResult("Please fill in the API key, sender email, and test recipient email.");
            return;
        }
        setResendTesting(true);
        setResendTestResult("");
        try {
            const res = await fetch("/api/integrations/resend/test", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    apiKey: resendApiKey,
                    fromName: resendFromName,
                    email: resendEmail,
                    recipientEmail: resendTestRecipient,
                }),
            });
            const data = await res.json();
            if (res.ok && data.success) {
                setResendTestResult("✓ Test email sent successfully! Message-ID: " + data.messageId);
            } else {
                setResendTestResult("❌ Verification failed: " + (data.error || "Unknown Resend error"));
            }
        } catch (err: any) {
            setResendTestResult("❌ Network error: " + (err?.message || "Failed to contact server"));
        } finally {
            setResendTesting(false);
        }
    };

    const handleSaveResend = async (e: React.FormEvent) => {
        e.preventDefault();
        setResendSaving(true);
        setResendConnectError("");
        try {
            const res = await fetch("/api/integrations/resend/connect", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    apiKey: resendApiKey,
                    fromName: resendFromName,
                    email: resendEmail,
                    inboundDomain: resendInboundDomain || undefined,
                    webhookSecret: resendWebhookSecret || undefined,
                    cloudflareZoneId: resendCloudflareZoneId.trim() || undefined,
                    cloudflareToken: resendCloudflareToken.trim() || undefined,
                }),
            });
            const data = await res.json();
            if (res.ok && data.success) {
                setSuccess(`Resend Mailbox (${data.email}) connected successfully!`);
                setResendCloudflareToken("");
                setShowResendModal(false);
                loadMailboxes();
            } else {
                setResendConnectError(data.error || "Failed to connect Resend mailbox.");
            }
        } catch {
            setResendConnectError("Failed to connect Resend mailbox.");
        } finally {
            setResendSaving(false);
        }
    };

    const openEditModal = (mb: ConnectedMailbox) => {
        setEditingMailbox(mb);
        setEditDailyLimit(mb.dailyLimit || 50);
        setEditMinDelay(mb.minDelaySeconds || 180);
        setEditDisplayName(mb.displayName || "");
        setEditWarmingUp(mb.isWarmingUp);
        setEditStatus(mb.status);
        setEditAssignedUserId(mb.assignedUserId || "");
    };

    const handleSaveControls = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!editingMailbox) return;
        setSavingControls(true);
        try {
            const res = await fetch(getBrowserApiUrl("/mailboxes"), {
                method: "PATCH",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    mailboxId: editingMailbox.id,
                    dailyLimit: Number(editDailyLimit),
                    minDelaySeconds: Number(editMinDelay),
                    displayName: editDisplayName || null,
                    isWarmingUp: editWarmingUp,
                    status: editStatus,
                    assignedUserId: editAssignedUserId || null,
                }),
            });
            const data = await res.json();
            if (res.ok && data.success) {
                setSuccess(`Controls updated for ${editingMailbox.email}`);
                setEditingMailbox(null);
                loadMailboxes();
            } else {
                setError(data.error || "Failed to update mailbox controls.");
            }
        } catch {
            setError("Failed to update mailbox controls.");
        } finally {
            setSavingControls(false);
        }
    };

    const disconnectMailbox = async (mailboxId: string) => {
        if (!await confirmAction("Disconnect this mailbox? Outreach for this account will stop.", "Disconnect")) return;
        try {
            await fetch(getBrowserApiUrl("/mailboxes"), {
                method: "DELETE",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ mailboxId }),
            });
            loadMailboxes();
        } catch {
            setError("Failed to disconnect mailbox.");
        }
    };

    const statusBadge = (mb: ConnectedMailbox) => {
        if (mb.status === "CONNECTED") {
            return <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold text-success bg-success/10 border border-success/20">● Active</span>;
        }
        if (mb.status === "NEEDS_RECONNECT") {
            return <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold text-warning bg-warning/10 border border-warning/20">⚠️ Reconnect</span>;
        }
        if (mb.status === "PAUSED") {
            return <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold text-primary bg-primary/10 border border-primary/20">⏸ Paused</span>;
        }
        return <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-semibold text-muted-foreground bg-muted border border-border">{mb.status}</span>;
    };

    const formatTimeRemaining = (dateStr?: string | null) => {
        if (!dateStr) return null;
        const target = new Date(dateStr).getTime();
        const diff = target - Date.now();
        if (diff <= 0) return "Expired";
        const hours = Math.floor(diff / (1000 * 60 * 60));
        if (hours > 48) return `${Math.floor(hours / 24)} days`;
        if (hours > 0) return `${hours} hrs`;
        return `${Math.floor(diff / (1000 * 60))} mins`;
    };

    return (
        <div className="text-foreground">
            <div className="max-w-4xl mx-auto py-6">
                <div className="mb-8">
                    <h1 className="text-3xl font-bold text-foreground tracking-tight">Connected Mailboxes & Observability</h1>
                    <p className="mt-2 text-muted-foreground text-sm">
                        Manage send capacity, throttle rates, OAuth token health, and Pub/Sub push watch synchronization.
                    </p>
                </div>

                {success && (
                    <div className="mb-6 rounded-xl border border-success/30 bg-success/10 p-4 text-sm text-success flex items-center justify-between">
                        <span>{success}</span>
                        <button onClick={() => setSuccess("")} className="text-xs text-success hover:underline">Dismiss</button>
                    </div>
                )}
                {error && (
                    <div className="mb-6 rounded-xl border border-chart-4/30 bg-chart-4/10 p-4 text-sm text-destructive flex items-center justify-between">
                        <span>{error}</span>
                        <button onClick={() => setError("")} className="text-xs text-destructive hover:underline">Dismiss</button>
                    </div>
                )}

                {defaultSender && <label className="mb-6 block space-y-2 rounded-xl border border-border p-4 text-sm">
                    <span className="block font-semibold">Default sender for new campaigns</span>
                    <select className="rounded border border-border bg-background p-2" value={defaultSender.mailboxId ?? ""}
                        disabled={!defaultSender.canEdit || savingDefault} onChange={(event) => void saveDefaultSender(event.target.value || null)}>
                        <option value="">Choose a sender automatically</option>
                        {defaultSender.choices.map(({ id, email }) => <option key={id} value={id}>{email}</option>)}
                    </select>
                </label>}

                <div className="mb-8 grid grid-cols-1 sm:grid-cols-4 gap-3">
                    {/* Connect Google */}
                    <button
                        data-write onClick={connectGmail}
                        disabled={connecting}
                        className="flex items-center justify-center gap-2 bg-primary hover:bg-primary/90 disabled:opacity-50 text-primary-foreground px-4 py-3 rounded-xl font-semibold text-sm transition shadow-lg shadow-primary/20"
                    >
                        <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" fill="currentColor">
                            <path d="M20.64 12.2c0-.638-.057-1.252-.164-1.84H12v3.481h4.844a4.14 4.14 0 0 1-1.796 2.716v2.259h2.908c1.702-1.567 2.684-3.875 2.684-6.616Z" />
                            <path d="M12 21c2.43 0 4.467-.806 5.956-2.184l-2.908-2.259c-.806.54-1.837.86-3.048.86-2.344 0-4.328-1.584-5.036-3.711H3.957v2.332A8.997 8.997 0 0 0 12 21Z" />
                            <path d="M6.964 13.71a5.41 5.41 0 0 1-.282-1.71c0-.593.102-1.17.282-1.71V7.958H3.957A8.996 8.996 0 0 0 3 12c0 1.452.348 2.827.957 4.042l3.007-2.332Z" />
                            <path d="M12 6.58c1.321 0 2.508.454 3.44 1.345l2.582-2.58C16.463 3.891 14.426 3 12 3a8.997 8.997 0 0 0-8.043 4.958l3.007 2.332C7.672 8.163 9.656 6.58 12 6.58Z" />
                        </svg>
                        Google Workspace
                    </button>

                    {/* Connect Microsoft */}
                    <button
                        onClick={connectMicrosoft}
                        className="flex items-center justify-center gap-2 bg-primary hover:bg-primary/90 text-primary-foreground px-4 py-3 rounded-xl font-semibold text-sm transition shadow-lg shadow-primary/20"
                    >
                        <svg className="w-4 h-4 shrink-0" viewBox="0 0 23 23" fill="currentColor">
                            <path d="M0 0h11v11H0zM12 0h11v11H12zM0 12h11v11H0zM12 12h11v11H12z" />
                        </svg>
                        Microsoft 365
                    </button>

                    {/* Connect SMTP */}
                    <button
                        onClick={() => setShowSmtpModal(true)}
                        className="flex items-center justify-center gap-2 bg-muted hover:bg-accent text-foreground px-4 py-3 rounded-xl font-semibold text-sm border border-border transition"
                    >
                        ⚡ Custom SMTP
                    </button>

                    {/* Connect Resend */}
                    <button
                        onClick={() => setShowResendModal(true)}
                        className="flex items-center justify-center gap-2 bg-muted hover:bg-accent text-foreground px-4 py-3 rounded-xl font-semibold text-sm border border-border transition"
                    >
                        ✉️ Resend
                    </button>
                </div>

                {loading ? (
                    <div className="flex items-center justify-center py-20">
                        <div className="w-8 h-8 border-2 border-primary/30 border-t-transparent rounded-full animate-spin" />
                    </div>
                ) : mailboxes.length === 0 ? (
                    <div className="glass p-12 text-center">
                        <div className="text-5xl mb-4">📭</div>
                        <h2 className="text-xl font-semibold text-foreground mb-2">No mailboxes connected</h2>
                        <p className="text-muted-foreground text-sm max-w-md mx-auto">
                            Connect Google Workspace, Microsoft 365, or Custom SMTP to unlock automated cold outreach and reply tracking.
                        </p>
                    </div>
                ) : (
                    <div className="space-y-4">
                        {mailboxes.map((mb) => {
                            const pct = Math.min(100, Math.round((mb.sentToday / (mb.dailyLimit || 1)) * 100));
                            const tokenTime = formatTimeRemaining(mb.tokenExpiresAt);
                            const watchTime = formatTimeRemaining(mb.metadata?.gmailWatchExpirationAt);
                            const hasError = mb.metadata?.lastWatchError || mb.metadata?.lastSyncError;

                            return (
                                <div key={mb.id} className="glass p-5 space-y-4 transition hover:border-border">
                                    {/* Main Row */}
                                    <div className="flex items-start justify-between gap-4">
                                        <div className="flex items-start gap-3.5 min-w-0">
                                            <div className="shrink-0 w-11 h-11 rounded-xl bg-primary/20 border border-primary/30 flex items-center justify-center text-primary font-bold text-base uppercase mt-0.5">
                                                {mb.email[0]}
                                            </div>
                                            <div className="min-w-0 space-y-1">
                                                <div className="flex items-center gap-2 flex-wrap">
                                                    <p className="text-foreground font-bold text-base truncate">{mb.email}</p>
                                                    <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-muted text-foreground uppercase tracking-wider">
                                                        {mb.provider || "GOOGLE"}
                                                    </span>
                                                    {statusBadge(mb)}
                                                </div>
                                                {mb.displayName && (
                                                    <p className="text-muted-foreground text-xs">{mb.displayName}</p>
                                                )}
                                            </div>
                                        </div>

                                        <div className="flex items-center gap-2 shrink-0">
                                            {mb.status === "NEEDS_RECONNECT" && (
                                                <button
                                                    data-write onClick={connectGmail}
                                                    className="px-3 py-1.5 rounded-lg bg-warning hover:bg-warning/90 text-warning-foreground font-semibold text-xs transition shadow"
                                                >
                                                    Reconnect
                                                </button>
                                            )}
                                            <button
                                                onClick={() => openEditModal(mb)}
                                                className="px-3 py-1.5 rounded-lg bg-muted hover:bg-accent text-foreground font-semibold text-xs border border-border transition"
                                            >
                                                ⚙️ Controls
                                            </button>
                                            <button
                                                data-write onClick={() => disconnectMailbox(mb.id)}
                                                className="px-3 py-1.5 rounded-lg text-destructive hover:bg-chart-4/10 font-semibold text-xs transition"
                                            >
                                                Disconnect
                                            </button>
                                        </div>
                                    </div>

                                    {/* Daily Send Capacity & Throttle Progress */}
                                    <div className="bg-muted rounded-xl p-3.5 border border-border space-y-2 text-xs">
                                        <div className="flex items-center justify-between text-foreground">
                                            <span className="font-medium flex items-center gap-1.5">
                                                <span>📊 Daily Volume</span>
                                                <span className="text-muted-foreground">({mb.sentToday} / {mb.dailyLimit} sent)</span>
                                            </span>
                                            <span className="text-muted-foreground">
                                                Min Delay: <strong className="text-foreground">{mb.minDelaySeconds || 180}s</strong>
                                            </span>
                                        </div>
                                        <div className="w-full bg-muted rounded-full h-2 overflow-hidden">
                                            <div
                                                className={`h-full transition-all duration-500 ${pct >= 90 ? "bg-chart-4" : pct >= 70 ? "bg-warning" : "bg-primary"}`}
                                                style={{ width: `${pct}%` }}
                                            />
                                        </div>
                                        <div className="flex items-center justify-between text-[11px] text-muted-foreground">
                                            <span>{pct}% quota used today</span>
                                            <span>Last sent: {mb.lastSentAt ? new Date(mb.lastSentAt).toLocaleTimeString() : "Never"}</span>
                                        </div>
                                    </div>

                                    {/* Observability & Health Grid */}
                                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs">
                                        {/* OAuth Token Expiry */}
                                        <div className="bg-muted rounded-lg p-2.5 border border-border">
                                            <span className="text-muted-foreground block text-[10px] uppercase font-semibold">OAuth Token</span>
                                            <span className="text-foreground font-medium truncate block mt-0.5">
                                                {tokenTime ? (tokenTime === "Expired" ? "❌ Expired" : `🔑 ${tokenTime} left`) : "Active"}
                                            </span>
                                        </div>

                                        {/* Gmail Watch Expiration */}
                                        <div className="bg-muted rounded-lg p-2.5 border border-border">
                                            <span className="text-muted-foreground block text-[10px] uppercase font-semibold">Pub/Sub Watch</span>
                                            <span className="text-foreground font-medium truncate block mt-0.5">
                                                {watchTime ? (watchTime === "Expired" ? "⚠️ Watch Due" : `📡 ${watchTime}`) : "Active"}
                                            </span>
                                        </div>

                                        {/* Warmup Status */}
                                        <div className="bg-muted rounded-lg p-2.5 border border-border">
                                            <span className="text-muted-foreground block text-[10px] uppercase font-semibold">Warmup State</span>
                                            {mb.warmupActivity ? <>
                                                <span className="text-foreground font-medium block mt-0.5">
                                                    {mb.isWarmingUp
                                                        ? "Warming, day " + (mb.warmupDay ?? 0) + " of " + (mb.warmupTargetDays || 30)
                                                            + ". Today's cap " + Math.min(mb.dailyLimit, 5 + 5 * (mb.warmupDay ?? 0))
                                                        : "Warm"}
                                                </span>
                                                {mb.isWarmingUp && mb.warmupActivity.holdReason && <p className="text-muted-foreground mt-1">
                                                    {warmupHoldLabels[mb.warmupActivity.holdReason]}
                                                </p>}
                                                {mb.isWarmingUp && mb.warmupActivity.realSendsOnly && <p className="text-muted-foreground mt-1">
                                                    Warmup uses your real sends only.
                                                </p>}
                                            </> : <span className="text-foreground font-medium block mt-0.5">
                                                {mb.isWarmingUp ? `Ramp day ${mb.warmupDay || 0}/${mb.warmupTargetDays || 30}` : "Ramp off"}
                                            </span>}
                                        </div>

                                        {/* History Cursor */}
                                        <div className="bg-muted rounded-lg p-2.5 border border-border">
                                            <span className="text-muted-foreground block text-[10px] uppercase font-semibold">History Cursor</span>
                                            <span className="text-foreground font-medium truncate block mt-0.5 font-mono text-[11px]">
                                                {mb.historyId ? `#${mb.historyId}` : "Not synced"}
                                            </span>
                                        </div>
                                    </div>

                                    {/* Engagement Stats Row */}
                                    <div className="flex items-center gap-4 text-xs text-muted-foreground pt-1 border-t border-border">
                                        <span>📨 <strong className="text-foreground">{mb.replyCount || 0}</strong> replies</span>
                                        <span>👁️ <strong className="text-foreground">{mb.openCount || 0}</strong> opens</span>
                                        <span>🎯 <strong className="text-foreground">{mb.clickCount || 0}</strong> clicks</span>
                                        <span className="text-destructive">🚨 <strong>{mb.bounceCount || 0}</strong> bounces</span>
                                        {mb.lastSyncAt && (
                                            <span className="ml-auto text-muted-foreground text-[11px]">
                                                Synced {new Date(mb.lastSyncAt).toLocaleTimeString()}
                                            </span>
                                        )}
                                    </div>

                                    {mb.status === "CONNECTED" && <InboxPlacementCard mailboxId={mb.id} />}

                                    {/* Error Banner if any */}
                                    {hasError && (
                                        <div className="rounded-lg bg-chart-4/10 border border-chart-4/20 p-2.5 text-xs text-destructive flex items-center gap-2">
                                            <span>⚠️</span>
                                            <span>Sync Error: {mb.metadata?.lastWatchError || mb.metadata?.lastSyncError}</span>
                                        </div>
                                    )}
                                </div>
                            );
                        })}
                    </div>
                )}

                {/* Sending Domains (Resend) */}
                <div className="mt-10">
                    <div className="mb-4">
                        <h2 className="text-xl font-bold text-foreground">Sending Domains (Resend)</h2>
                        <p className="mt-1 text-muted-foreground text-sm">
                            Register and verify domains you send from via Resend, and control per-domain open/click tracking. Requires a connected Resend mailbox.
                        </p>
                    </div>

                    {domainActionError && (
                        <div className="mb-4 rounded-xl border border-chart-4/30 bg-chart-4/10 p-3 text-xs text-destructive flex items-center justify-between">
                            <span>{domainActionError}</span>
                            <button onClick={() => setDomainActionError("")} className="text-destructive hover:underline">Dismiss</button>
                        </div>
                    )}

                    <div className="glass p-5 space-y-4">
                        <div className="flex gap-2">
                            <input
                                type="text"
                                placeholder="mail.yourdomain.com"
                                value={newDomainInput}
                                onChange={(e) => setNewDomainInput(e.target.value)}
                                onKeyDown={(e) => { if (e.key === "Enter") checkOrAddResendDomain(newDomainInput); }}
                                className="flex-1 bg-muted border border-border rounded-lg p-2 text-foreground text-sm"
                            />
                            <button
                                data-write onClick={() => checkOrAddResendDomain(newDomainInput)}
                                disabled={!newDomainInput.trim() || domainActionBusy === newDomainInput}
                                className="bg-primary hover:bg-primary/90 disabled:opacity-50 px-4 py-2 rounded-lg text-primary-foreground font-semibold text-xs shrink-0"
                            >
                                {domainActionBusy === newDomainInput ? "Checking…" : "Add / Check Domain"}
                            </button>
                        </div>

                        {domainsLoading ? (
                            <p className="text-muted-foreground text-xs">Loading domains…</p>
                        ) : resendDomains.length === 0 ? (
                            <p className="text-muted-foreground text-xs">No sending domains registered yet.</p>
                        ) : (
                            <div className="space-y-3 pt-2 border-t border-border">
                                {resendDomains.map((d) => {
                                    const full = domainCheckResults[d.domain];
                                    const busy = domainActionBusy === d.domain;
                                    return (
                                        <div key={d.domain} className="rounded-xl border border-border p-3.5 space-y-2.5">
                                            <div className="flex items-center justify-between gap-3 flex-wrap">
                                                <div className="flex items-center gap-2 min-w-0">
                                                    <p className="text-foreground font-semibold text-sm truncate">{d.domain}</p>
                                                    {d.status === "VERIFIED" ? (
                                                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold text-success bg-success/10 border border-success/20">● Verified</span>
                                                    ) : (
                                                        <span className="inline-flex items-center px-2 py-0.5 rounded-full text-[10px] font-semibold text-warning bg-warning/10 border border-warning/20">⚠ {d.status === "MISSING" ? "Missing records" : "Unknown"}</span>
                                                    )}
                                                </div>
                                                <div className="flex items-center gap-2 shrink-0">
                                                    <button
                                                        data-write onClick={() => checkOrAddResendDomain(d.domain)}
                                                        disabled={busy}
                                                        className="px-3 py-1.5 rounded-lg bg-muted hover:bg-accent text-foreground text-xs font-semibold disabled:opacity-50"
                                                    >
                                                        {busy ? "Checking…" : "Re-check"}
                                                    </button>
                                                    <button
                                                        data-write onClick={() => removeResendDomain(d.domain)}
                                                        disabled={busy}
                                                        className="px-3 py-1.5 rounded-lg bg-chart-4/10 hover:bg-chart-4/20 border border-chart-4/20 text-destructive text-xs font-semibold disabled:opacity-50"
                                                    >
                                                        Remove
                                                    </button>
                                                </div>
                                            </div>

                                            {d.failureReason && d.status !== "VERIFIED" && (
                                                <p className="text-[11px] text-muted-foreground">Missing: {d.failureReason}</p>
                                            )}

                                            {full && (
                                                <div className="flex items-center gap-4 pt-2 border-t border-border text-xs">
                                                    <label className="flex items-center gap-1.5 text-foreground">
                                                        <input
                                                            type="checkbox"
                                                            checked={full.openTracking}
                                                            disabled={busy}
                                                            onChange={(e) => toggleResendDomainTracking(d.domain, { openTracking: e.target.checked })}
                                                            className="rounded bg-muted border-border"
                                                        />
                                                        Open tracking
                                                    </label>
                                                    <label className="flex items-center gap-1.5 text-foreground">
                                                        <input
                                                            type="checkbox"
                                                            checked={full.clickTracking}
                                                            disabled={busy}
                                                            onChange={(e) => toggleResendDomainTracking(d.domain, { clickTracking: e.target.checked })}
                                                            className="rounded bg-muted border-border"
                                                        />
                                                        Click tracking
                                                    </label>
                                                </div>
                                            )}
                                        </div>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                </div>
            </div>

            {/* Mailbox Edit Controls Modal */}
            {editingMailbox && (
                <div ref={controlsDialogRef} role="dialog" aria-modal="true" aria-labelledby="controls-modal-title" className="fixed inset-0 z-50 bg-foreground/80 flex items-center justify-center p-4">
                    <div className="glass max-w-md w-full p-6 space-y-4">
                        <div className="flex items-center justify-between border-b border-border pb-3">
                            <h2 id="controls-modal-title" className="text-lg font-bold text-foreground">Mailbox Controls — {editingMailbox.email}</h2>
                            <button onClick={() => setEditingMailbox(null)} aria-label="Close dialog" className="text-muted-foreground hover:text-foreground">✕</button>
                        </div>
                        <form data-write onSubmit={handleSaveControls} className="space-y-4 text-sm">
                            <div>
                                <label htmlFor="mailboxes-page-from-display-name" className="block text-muted-foreground text-xs mb-1">From Display Name</label>
                                <input id="mailboxes-page-from-display-name" aria-label="From Display Name"
                                    type="text"
                                    value={editDisplayName}
                                    onChange={(e) => setEditDisplayName(e.target.value)}
                                    placeholder="e.g. John from Sales"
                                    className="w-full bg-muted border border-border rounded-lg p-2.5 text-foreground"
                                />
                            </div>

                            <div className="grid grid-cols-2 gap-3">
                                <div>
                                    <label htmlFor="mailboxes-page-daily-limit-1-2000" className="block text-muted-foreground text-xs mb-1">Daily Limit (1 - 2000)</label>
                                    <input id="mailboxes-page-daily-limit-1-2000" aria-label="Daily Limit (1 - 2000)"
                                        type="number"
                                        min={1}
                                        max={2000}
                                        value={editDailyLimit}
                                        onChange={(e) => setEditDailyLimit(Number(e.target.value))}
                                        required
                                        className="w-full bg-muted border border-border rounded-lg p-2.5 text-foreground"
                                    />
                                </div>
                                <div>
                                    <label htmlFor="mailboxes-page-min-send-delay-sec" className="block text-muted-foreground text-xs mb-1">Min Send Delay (Sec)</label>
                                    <input id="mailboxes-page-min-send-delay-sec" aria-label="Min Send Delay (Sec)"
                                        type="number"
                                        min={30}
                                        max={86400}
                                        value={editMinDelay}
                                        onChange={(e) => setEditMinDelay(Number(e.target.value))}
                                        required
                                        className="w-full bg-muted border border-border rounded-lg p-2.5 text-foreground"
                                    />
                                </div>
                            </div>

                            <div className="space-y-2 pt-2 border-t border-border">
                                <label htmlFor="mailboxes-page-mailbox-status" className="block text-muted-foreground text-xs">Mailbox Status</label>
                                <select id="mailboxes-page-mailbox-status" aria-label="Mailbox Status"
                                    value={editStatus}
                                    onChange={(e) => setEditStatus(e.target.value)}
                                    className="w-full bg-muted border border-border rounded-lg p-2.5 text-foreground"
                                >
                                    <option value="CONNECTED">CONNECTED — Active Sending</option>
                                    <option value="PAUSED">PAUSED — Pause Outreach</option>
                                </select>
                            </div>

                            <div className="space-y-2 pt-2 border-t border-border">
                                <label htmlFor="mailboxes-page-assigned-rep" className="block text-muted-foreground text-xs">Assigned Rep</label>
                                <select id="mailboxes-page-assigned-rep" aria-label="Assigned Rep"
                                    value={editAssignedUserId}
                                    onChange={(e) => setEditAssignedUserId(e.target.value)}
                                    className="w-full bg-muted border border-border rounded-lg p-2.5 text-foreground"
                                >
                                    <option value="">Unassigned — available to any campaign sender rotation</option>
                                    {teamMembers.map((member) => (
                                        <option key={member.userId} value={member.userId}>
                                            {member.name || member.email || member.userId}
                                        </option>
                                    ))}
                                </select>
                                <p className="text-[10px] text-muted-foreground">
                                    When assigned, campaign sends prefer this mailbox for the assigned rep's own outreach.
                                </p>
                            </div>

                            <div className="flex items-center gap-2 pt-2">
                                <input
                                    type="checkbox"
                                    id="isWarmingUp"
                                    checked={editWarmingUp}
                                    onChange={(e) => setEditWarmingUp(e.target.checked)}
                                    className="rounded bg-muted border-border"
                                />
                                <label htmlFor="isWarmingUp" className="text-foreground text-xs">
                                    Gradually increase the daily sending limit
                                </label>
                            </div>
                            {editingMailbox.provider === "RESEND" && (
                                <p className="text-muted-foreground text-xs">
                                    This ramp applies to the emails you send through Resend. The seed mailbox runner supports Gmail and SMTP.
                                </p>
                            )}

                            <div className="pt-3 flex justify-end gap-2 border-t border-border">
                                <button type="button" onClick={() => setEditingMailbox(null)} className="px-4 py-2 rounded-lg bg-muted hover:bg-accent text-foreground text-xs font-semibold">
                                    Cancel
                                </button>
                                <button type="submit" disabled={savingControls} className="px-4 py-2 rounded-lg bg-primary hover:bg-primary/90 text-primary-foreground font-semibold text-xs">
                                    {savingControls ? "Saving…" : "Save Controls"}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* Custom SMTP Modal Dialog */}
            {showSmtpModal && (
                <div ref={smtpDialogRef} role="dialog" aria-modal="true" aria-labelledby="smtp-modal-title" className="fixed inset-0 z-50 bg-foreground/80 flex items-center justify-center p-4">
                    <div className="glass max-w-lg w-full p-6 space-y-4">
                        <div className="flex items-center justify-between border-b border-border pb-3">
                            <h2 id="smtp-modal-title" className="text-xl font-bold text-foreground">Connect Custom SMTP Mailbox</h2>
                            <button onClick={() => setShowSmtpModal(false)} aria-label="Close dialog" className="text-muted-foreground hover:text-foreground">✕</button>
                        </div>
                        <form data-write onSubmit={handleSaveSmtp} className="space-y-3 text-sm">
                            <div className="grid grid-cols-2 gap-3">
                                <div>
                                    <label htmlFor="mailboxes-page-smtp-host" className="block text-muted-foreground text-xs mb-1">SMTP Host</label>
                                    <input id="mailboxes-page-smtp-host" type="text" placeholder="smtp.domain.com" value={smtpHost} onChange={(e) => setSmtpHost(e.target.value)} required className="w-full bg-muted border border-border rounded-lg p-2 text-foreground" />
                                </div>
                                <div>
                                    <label htmlFor="mailboxes-page-port" className="block text-muted-foreground text-xs mb-1">Port</label>
                                    <input id="mailboxes-page-port" type="number" placeholder="587" value={smtpPort} onChange={(e) => setSmtpPort(e.target.value)} required className="w-full bg-muted border border-border rounded-lg p-2 text-foreground" />
                                </div>
                            </div>
                            <div className="flex items-center gap-2">
                                <input type="checkbox" id="secure" checked={smtpSecure} onChange={(e) => setSmtpSecure(e.target.checked)} className="rounded bg-muted" />
                                <label htmlFor="secure" className="text-foreground text-xs">Use SSL/TLS (Port 465)</label>
                            </div>
                            <div className="grid grid-cols-2 gap-3">
                                <div>
                                    <label htmlFor="mailboxes-page-username-auth-email" className="block text-muted-foreground text-xs mb-1">Username / Auth Email</label>
                                    <input id="mailboxes-page-username-auth-email" type="text" placeholder="user@domain.com" value={smtpUser} onChange={(e) => setSmtpUser(e.target.value)} required className="w-full bg-muted border border-border rounded-lg p-2 text-foreground" />
                                </div>
                                <div>
                                    <label htmlFor="mailboxes-page-password" className="block text-muted-foreground text-xs mb-1">Password</label>
                                    <input id="mailboxes-page-password" type="password" placeholder="••••••••" value={smtpPassword} onChange={(e) => setSmtpPassword(e.target.value)} required className="w-full bg-muted border border-border rounded-lg p-2 text-foreground" />
                                </div>
                            </div>
                            <div className="grid grid-cols-2 gap-3">
                                <div>
                                    <label htmlFor="mailboxes-page-from-display-name-2" className="block text-muted-foreground text-xs mb-1">From Display Name</label>
                                    <input id="mailboxes-page-from-display-name-2" type="text" placeholder="John Doe" value={smtpFromName} onChange={(e) => setSmtpFromName(e.target.value)} required className="w-full bg-muted border border-border rounded-lg p-2 text-foreground" />
                                </div>
                                <div>
                                    <label htmlFor="mailboxes-page-from-sender-email" className="block text-muted-foreground text-xs mb-1">From Sender Email</label>
                                    <input id="mailboxes-page-from-sender-email" type="email" placeholder="john@domain.com" value={smtpEmail} onChange={(e) => setSmtpEmail(e.target.value)} required className="w-full bg-muted border border-border rounded-lg p-2 text-foreground" />
                                </div>
                            </div>

                            <div>
                                <label htmlFor="mailboxes-page-dkim-selector-optional" className="block text-muted-foreground text-xs mb-1">DKIM selector (optional)</label>
                                <input id="mailboxes-page-dkim-selector-optional" type="text" placeholder="e.g. s1 or mail" value={smtpDkimSelector} onChange={(e) => setSmtpDkimSelector(e.target.value)} className="w-full bg-muted border border-border rounded-lg p-2 text-foreground" />
                                <p className="mt-1 text-xs text-muted-foreground">Your mail provider shows this where it gives you the DKIM record. Leave it empty and we will try common ones.</p>
                            </div>

                            <div className="pt-2 border-t border-border">
                                <label htmlFor="mailboxes-page-send-verification-test-email" className="block text-muted-foreground text-xs mb-1">Send Verification Test Email To:</label>
                                <div className="flex gap-2">
                                    <input id="mailboxes-page-send-verification-test-email" type="email" placeholder="mytest@domain.com" value={smtpTestRecipient} onChange={(e) => setSmtpTestRecipient(e.target.value)} className="w-full bg-muted border border-border rounded-lg p-2 text-foreground text-xs" />
                                    <button type="button" data-write onClick={handleTestSmtp} disabled={smtpTesting} className="bg-primary hover:bg-primary/90 px-3 py-1.5 rounded-lg text-primary-foreground font-semibold text-xs shrink-0">
                                        {smtpTesting ? "Testing…" : "Send Test"}
                                    </button>
                                </div>
                                {smtpTestResult && (
                                    <p className={`mt-1 text-xs ${smtpTestResult.startsWith("✓") ? "text-success" : "text-destructive"}`}>{smtpTestResult}</p>
                                )}
                            </div>

                            <div className="pt-3 flex justify-end gap-2">
                                <button type="button" onClick={() => setShowSmtpModal(false)} className="px-4 py-2 rounded-lg bg-muted hover:bg-accent text-foreground text-xs font-semibold">Cancel</button>
                                <button type="submit" disabled={smtpSaving} className="px-4 py-2 rounded-lg bg-success hover:bg-success/90 text-primary-foreground font-semibold text-xs">
                                    {smtpSaving ? "Connecting…" : "Verify & Connect Mailbox"}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}

            {/* Resend Modal Dialog */}
            {showResendModal && (
                <div ref={resendDialogRef} role="dialog" aria-modal="true" aria-labelledby="resend-modal-title" className="fixed inset-0 z-50 bg-foreground/80 flex items-center justify-center p-4">
                    <div className="glass max-w-lg w-full p-6 space-y-4">
                        <div className="flex items-center justify-between border-b border-border pb-3">
                            <h2 id="resend-modal-title" className="text-xl font-bold text-foreground">Connect Resend Mailbox</h2>
                            <button onClick={() => { setResendCloudflareToken(""); setResendConnectError(""); setShowResendModal(false); }} aria-label="Close dialog" className="text-muted-foreground hover:text-foreground">✕</button>
                        </div>
                        <form data-write onSubmit={handleSaveResend} className="space-y-3 text-sm">
                            <div>
                                <label htmlFor="mailboxes-page-resend-api-key" className="block text-muted-foreground text-xs mb-1">Resend API Key</label>
                                <input id="mailboxes-page-resend-api-key" type="password" placeholder="re_xxxxxxxxxxxx" value={resendApiKey} onChange={(e) => setResendApiKey(e.target.value)} required className="w-full bg-muted border border-border rounded-lg p-2 text-foreground" />
                            </div>
                            <div className="grid grid-cols-2 gap-3">
                                <div>
                                    <label htmlFor="mailboxes-page-from-display-name-3" className="block text-muted-foreground text-xs mb-1">From Display Name</label>
                                    <input id="mailboxes-page-from-display-name-3" type="text" placeholder="John Doe" value={resendFromName} onChange={(e) => setResendFromName(e.target.value)} required className="w-full bg-muted border border-border rounded-lg p-2 text-foreground" />
                                </div>
                                <div>
                                    <label htmlFor="mailboxes-page-from-sender-email-verified" className="block text-muted-foreground text-xs mb-1">From Sender Email (verified domain)</label>
                                    <input id="mailboxes-page-from-sender-email-verified" type="email" placeholder="john@domain.com" value={resendEmail} onChange={(e) => setResendEmail(e.target.value)} required className="w-full bg-muted border border-border rounded-lg p-2 text-foreground" />
                                </div>
                            </div>

                            <details className="pt-2 border-t border-border">
                                <summary className="cursor-pointer text-xs font-semibold text-primary">Set up DNS with Cloudflare</summary>
                                <p className="my-2 text-xs text-muted-foreground">
                                    Use a token scoped to this zone with Zone Read and DNS Edit. We add Resend's DNS records and check verification when you connect.
                                </p>
                                <label htmlFor="resend-cloudflare-zone" className="block text-xs mb-1">Cloudflare zone ID</label>
                                <input id="resend-cloudflare-zone" value={resendCloudflareZoneId} onChange={(e) => setResendCloudflareZoneId(e.target.value)} className="w-full bg-muted border border-border rounded-lg p-2" />
                                <label htmlFor="resend-cloudflare-token" className="block text-xs mt-2 mb-1">Cloudflare token</label>
                                <input id="resend-cloudflare-token" type="password" autoComplete="off" value={resendCloudflareToken} onChange={(e) => setResendCloudflareToken(e.target.value)} className="w-full bg-muted border border-border rounded-lg p-2" />
                            </details>

                            <div className="pt-2 border-t border-border">
                                <button
                                    type="button"
                                    onClick={() => setResendShowReplyCapture((v) => !v)}
                                    className="flex items-center justify-between w-full text-left text-xs font-semibold text-primary hover:text-primary"
                                >
                                    <span>⚙️ Reply Capture (optional, advanced)</span>
                                    <span>{resendShowReplyCapture ? "▲" : "▼"}</span>
                                </button>
                                {resendShowReplyCapture && (
                                    <div className="mt-2 space-y-3 bg-muted border border-border rounded-lg p-3">
                                        <p className="text-[11px] text-muted-foreground leading-relaxed">
                                            Resend doesn't have an inbox, so detecting a prospect's reply requires your own dedicated receiving domain. In <strong>your own</strong> Resend dashboard: (1) verify a subdomain you control for receiving (e.g. <code>reply.yourdomain.com</code>) and add the MX record Resend gives you — never reuse a domain you also send real mail from; (2) create a webhook for the <code>email.received</code> event pointed at <code>{process.env["NEXT_PUBLIC_RUNTIME_API_URL"] || "https://api.craftmyfunnel.live"}/webhooks/resend</code>; (3) paste that webhook's signing secret below. Until both fields are filled in, replies to this mailbox won't be detected.
                                        </p>
                                        <p className="text-[11px] text-muted-foreground leading-relaxed">
                                            For Domain Health reporting, also subscribe this webhook to <code>email.delivered</code>, <code>email.delivery_delayed</code>, <code>email.failed</code>, <code>email.bounced</code> and <code>email.complained</code>.
                                        </p>
                                        <div>
                                            <label htmlFor="mailboxes-page-your-verified-inbound-domain" className="block text-muted-foreground text-xs mb-1">Your Verified Inbound Domain</label>
                                            <input id="mailboxes-page-your-verified-inbound-domain" type="text" placeholder="reply.yourdomain.com" value={resendInboundDomain} onChange={(e) => setResendInboundDomain(e.target.value)} className="w-full bg-muted border border-border rounded-lg p-2 text-foreground text-xs" />
                                        </div>
                                        <div>
                                            <label htmlFor="mailboxes-page-your-webhook-signing-secret" className="block text-muted-foreground text-xs mb-1">Your Webhook Signing Secret</label>
                                            <input id="mailboxes-page-your-webhook-signing-secret" type="password" placeholder="whsec_xxxxxxxxxxxx" value={resendWebhookSecret} onChange={(e) => setResendWebhookSecret(e.target.value)} className="w-full bg-muted border border-border rounded-lg p-2 text-foreground text-xs" />
                                        </div>
                                    </div>
                                )}
                            </div>

                            <div className="pt-2 border-t border-border">
                                <label htmlFor="mailboxes-page-send-verification-test-email-2" className="block text-muted-foreground text-xs mb-1">Send Verification Test Email To:</label>
                                <div className="flex gap-2">
                                    <input id="mailboxes-page-send-verification-test-email-2" type="email" placeholder="mytest@domain.com" value={resendTestRecipient} onChange={(e) => setResendTestRecipient(e.target.value)} className="w-full bg-muted border border-border rounded-lg p-2 text-foreground text-xs" />
                                    <button type="button" data-write onClick={handleTestResend} disabled={resendTesting} className="bg-primary hover:bg-primary/90 px-3 py-1.5 rounded-lg text-primary-foreground font-semibold text-xs shrink-0">
                                        {resendTesting ? "Testing…" : "Send Test"}
                                    </button>
                                </div>
                                {resendTestResult && (
                                    <p className={`mt-1 text-xs ${resendTestResult.startsWith("✓") ? "text-success" : "text-destructive"}`}>{resendTestResult}</p>
                                )}
                            </div>

                            {resendConnectError && <p role="alert" className="text-xs text-destructive">{resendConnectError}</p>}
                            <div className="pt-3 flex justify-end gap-2">
                                <button type="button" onClick={() => { setResendCloudflareToken(""); setResendConnectError(""); setShowResendModal(false); }} className="px-4 py-2 rounded-lg bg-muted hover:bg-accent text-foreground text-xs font-semibold">Cancel</button>
                                <button type="submit" disabled={resendSaving} className="px-4 py-2 rounded-lg bg-success hover:bg-success/90 text-primary-foreground font-semibold text-xs">
                                    {resendSaving ? "Connecting…" : "Verify & Connect Mailbox"}
                                </button>
                            </div>
                        </form>
                    </div>
                </div>
            )}
        </div>
    );
}
