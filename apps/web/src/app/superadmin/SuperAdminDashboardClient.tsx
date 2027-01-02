"use client";

import { useDialogA11y } from "@/hooks/useDialogA11y";
import SendingTab from "./SendingTab";

import { useEffect, useMemo, useState } from "react";
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cpu,
  CreditCard,
  Database,
  DollarSign,
  History,
  Inbox,
  Briefcase,
  Handshake,
  KeyRound,
  Layers,
  Lock,
  LogOut,
  RefreshCw,
  Search,
  Server,
  Shield,
  Users,
  Wallet,
  X,
  Zap,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { GlassCard } from "@/components/ui/GlassCard";
import { ConfirmHost } from "@/components/ui/confirmAction";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { Telemetry } from "@/lib/analytics/telemetry";
import RedisCard, { redisNotice, type RedisStatus } from "./RedisCard";
import SystemTiles, { type SystemHealth } from "./SystemTiles";
import FeaturesTab from "./FeaturesTab";
import PlacementInboxesTab from "./PlacementInboxesTab";
import ServerErrorsTab from "./ServerErrorsTab";
import EnquiriesTab from "./EnquiriesTab";
import ApplicationsTab from "./ApplicationsTab";
import PartnersTab from "./PartnersTab";
import SearchReportTab from "./SearchReportTab";
import UserControls from "./UserControls";
import PlanOverride from "./PlanOverride";
import BannerCard from "./BannerCard";

type SuperOverview = {
  range: string;
  generatedAt: string;
  windowStart: string;
  totals: {
    users: number;
    teams: number;
    apiKeys: number;
    activeApiKeys: number;
    leads: number;
    campaigns: number;
    llmRequests: number;
    tokensIn: number;
    tokensOut: number;
    tokenCost: number;
    creditsSpent: number;
    auditEvents: number;
    systemEvents: number;
    userAttributedRequests: number;
    userAttributedTokens: number;
    newUsersInWindow?: number;
    activeUsersInWindow?: number;
    totalRevenueCents?: number;
    subscriptionsCount?: number;
    activeSubscriptionsCount?: number;
    failedJobsCount?: number;
    completedJobsCount?: number;
    queuedJobsCount?: number;
  };
  users: Array<{
    id: string;
    email: string;
    name?: string | null;
    role: string;
    enterpriseRole: string;
    suspendedAt?: string | null;
    credits: number;
    teamCount: number;
    creditsSpent: number;
    llmRequests: number;
    tokensIn: number;
    tokensOut: number;
    tokenCost: number;
    usageAttribution: "user" | "team";
    teams: Array<{ id: string; name: string; role: string; status: string }>;
  }>;
  teams: Array<{
    id: string;
    name: string;
    credits: number;
    memberCount: number;
    leadCount: number;
    campaignCount: number;
    apiKeyCount: number;
    activeApiKeyCount: number;
    lastApiKeyUsedAt?: string | null;
    llmRequests: number;
    tokensIn: number;
    tokensOut: number;
    tokenCost: number;
    creditsSpent: number;
  }>;
  billing?: {
    totalRevenueCents: number;
    subscriptions: Array<{
      id: string;
      status: string;
      gateway: string;
      currentPeriodEnd: string;
      createdAt: string;
      planName: string;
      monthlyPrice: number;
      userEmail: string;
      userName?: string | null;
    }>;
    invoices: Array<{
      id: string;
      invoiceNumber: string;
      type: string;
      description: string;
      amount: number;
      currency: string;
      gateway: string;
      status: string;
      createdAt: string;
      teamName?: string | null;
      userEmail?: string | null;
    }>;
  };
  system?: SystemHealth;
  jobHealth?: {
    counts: Record<string, number>;
    recentFailed: Array<{
      id: string;
      type: string;
      error?: string | null;
      attempts: number;
      createdAt: string;
      teamId?: string | null;
    }>;
  };
  outages?: {
    recentEvents: Array<{
      id: string;
      type: string;
      name: string;
      teamId?: string | null;
      timestamp: string;
    }>;
  };
  netjanaIntel?: {
    signatureEnforced: boolean;
    signalsInWindow: number;
    warmSignalsInWindow: number;
    lastReceivedAt: string | null;
  };
  infra?: {
    database: {
      sizeBytes: number;
      rowCounts: { leads: number; campaigns: number; emails: number; llmUsageLogs: number };
    };
    resend: { configured: boolean };
    render: { configured: boolean };
  };
  apiKeys: Array<{
    id: string;
    name: string;
    scopes: string[];
    isActive: boolean;
    lastUsedAt?: string | null;
    createdAt: string;
    teamId: string;
    teamName: string;
  }>;
  providers: Array<{ provider: string; requests: number; tokensIn: number; tokensOut: number; cost: number }>;
  models: Array<{ model: string; requests: number; tokensIn: number; tokensOut: number; cost: number }>;
  recentAudit: Array<{
    id: string;
    action: string;
    entity: string;
    entityId?: string | null;
    createdAt: string;
    user?: { email?: string | null; enterpriseRole?: string | null } | null;
    team?: { name?: string | null } | null;
  }>;
  recentSystemEvents: Array<{
    id: string;
    type: string;
    name: string;
    teamId: string;
    timestamp: string;
  }>;
};

type UserDetail = {
  id: string;
  email: string;
  name?: string | null;
  role: string;
  enterpriseRole: string;
  suspendedAt?: string | null;
  suspendedReason?: string | null;
  credits: number;
  createdAt: string;
  teams: Array<{ id: string; name: string; role: string; status: string }>;
  subscription: {
    status: string;
    currentPeriodEnd: string;
    gateway: string;
    planName: string;
    monthlyPrice: number;
    pastDue: boolean;
  } | null;
  invoices: Array<{
    id: string;
    invoiceNumber: string;
    description: string;
    amount: number;
    currency: string;
    status: string;
    createdAt: string;
  }>;
  creditLedger: Array<{ id: string; amount: number; reason: string; createdAt: string }>;
  llmUsage: {
    byProvider: Array<{ provider: string; requests: number; tokensIn: number; tokensOut: number; cost: number }>;
    byModel: Array<{ model: string; requests: number; tokensIn: number; tokensOut: number; cost: number }>;
  };
  auditLog: Array<{ id: string; action: string; entity: string; entityId?: string | null; createdAt: string; team?: { name?: string | null } | null }>;
};

type SuperAdminAuditEntry = {
  id: string;
  action: string;
  metadata: unknown;
  ipAddress: string | null;
  createdAt: string;
  user?: { email?: string | null } | null;
};

const rangeLabels: Record<string, string> = {
  "7d": "Last 7d",
  "30d": "Last 30d",
  "90d": "Last 90d",
};

function compactNumber(value: number) {
  return Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(value || 0);
}

function money(value: number) {
  return `$${(value || 0).toFixed(2)}`;
}

function formatBytes(bytes: number) {
  if (!bytes) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const exponent = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / Math.pow(1024, exponent)).toFixed(exponent === 0 ? 0 : 1)} ${units[exponent]}`;
}

function dateLabel(value?: string | null) {
  if (!value) return "Never";
  return new Date(value).toLocaleDateString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
}

const ADMIN_TOOLS = [
  { href: "/admin/users", label: "Users and roles" },
  { href: "/admin/invites", label: "Invites" },
  { href: "/admin/cms", label: "Site content" },
  { href: "/admin/rate-limits", label: "Rate limits" },
  { href: "/admin/client-errors", label: "Client errors" },
  { href: "/admin/observability", label: "Observability" },
  { href: "/admin/health", label: "Runtime health" },
  { href: "/admin/audit", label: "Audit trail" },
];

type TabType = "activity" | "usage" | "billing" | "api" | "health" | "serverErrors" | "enquiries" | "applications" | "partners" | "features" | "auditLog" | "sending" | "placement" | "searchReport";

export default function SuperAdminDashboardClient({ onLoggedOut }: { onLoggedOut: () => void }) {
  const [range, setRange] = useState("30d");
  const [activeTab, setActiveTab] = useState<TabType>("activity");
  const [data, setData] = useState<SuperOverview | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [searchFilter, setSearchFilter] = useState("");
  const [selectedUserId, setSelectedUserId] = useState<string | null>(null);
  const [userDetail, setUserDetail] = useState<UserDetail | null>(null);
  const [userDetailLoading, setUserDetailLoading] = useState(false);
  const [userDetailError, setUserDetailError] = useState<string | null>(null);
  const [auditEntries, setAuditEntries] = useState<SuperAdminAuditEntry[]>([]);
  const [auditLoading, setAuditLoading] = useState(false);
  const [redis, setRedis] = useState<RedisStatus | null>(null);
  const [redisError, setRedisError] = useState<string | null>(null);
  const [redisSaving, setRedisSaving] = useState(false);
  const [replayed, setReplayed] = useState<Record<string, string>>({});

  const replayJob = async (jobId: string) => {
    setReplayed((prev) => ({ ...prev, [jobId]: "Replaying..." }));
    const response = await fetch(`/api/superadmin/jobs/${encodeURIComponent(jobId)}/replay`, { method: "POST" }).catch(() => null);
    if (response?.status === 401) return onLoggedOut();
    const json = await response?.json().catch(() => ({}));
    setReplayed((prev) => ({ ...prev, [jobId]: response?.ok ? "Queued again" : `Failed: ${json?.error || "request failed"}` }));
  };

  const loadRedis = async () => {
    try {
      const response = await fetch("/api/superadmin/redis", { cache: "no-store" });
      if (response.status === 401) return onLoggedOut();
      const json = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(json.error || `HTTP ${response.status}`);
      setRedis(json);
      setRedisError(null);
    } catch (redisLoadError: any) {
      setRedisError(redisLoadError?.message || "Failed to load Redis status");
    }
  };

  const toggleRedis = async (enabled: boolean) => {
    setRedisSaving(true);
    try {
      const response = await fetch("/api/superadmin/redis", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ enabled }),
      });
      if (response.status === 401) return onLoggedOut();
      const json = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(json.error || `HTTP ${response.status}`);
      setRedis(json);
      setRedisError(null);
    } catch (redisSaveError: any) {
      setRedisError(redisSaveError?.message || "Failed to change Redis");
    } finally {
      setRedisSaving(false);
    }
  };

  const load = async (nextRange = range) => {
    setLoading(true);
    setError(null);
    try {
      const response = await fetch(`/api/superadmin/overview?range=${nextRange}`, {
        cache: "no-store",
      });
      if (response.status === 401) {
        onLoggedOut();
        return;
      }
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      const json = await response.json();
      setData(json);
      Telemetry.adminViewAccessed("super_overview");
    } catch (loadError: any) {
      setData(null);
      setError(loadError?.message || "Failed to load super admin overview");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load(range);
    void loadRedis();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range]);

  const logout = async () => {
    await fetch("/api/superadmin/logout", { method: "POST" }).catch(() => {});
    onLoggedOut();
  };

  const openUserDetail = async (userId: string) => {
    setSelectedUserId(userId);
    setUserDetail(null);
    setUserDetailError(null);
    setUserDetailLoading(true);
    try {
      const response = await fetch(`/api/superadmin/users/${userId}?range=${range}`, { cache: "no-store" });
      if (response.status === 401) {
        onLoggedOut();
        return;
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      setUserDetail(await response.json());
    } catch (detailError: any) {
      setUserDetailError(detailError?.message || "Failed to load user detail");
    } finally {
      setUserDetailLoading(false);
    }
  };

  useEffect(() => {
    if (activeTab !== "auditLog") return;
    setAuditLoading(true);
    fetch("/api/superadmin/audit-log?limit=100", { cache: "no-store" })
      .then((res) => (res.status === 401 ? onLoggedOut() : res.json()))
      .then((json) => setAuditEntries(json?.entries || []))
      .catch(() => setAuditEntries([]))
      .finally(() => setAuditLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  const summary = useMemo(() => {
    if (!data) return [];
    const revenueDollars = (data.totals.totalRevenueCents || 0) / 100;
    return [
      {
        label: "Total Users",
        value: data.totals.users.toLocaleString(),
        sub: `${data.totals.activeUsersInWindow || 0} active in ${range}`,
        icon: Users,
        color: "text-primary",
      },
      {
        label: "Platform Revenue",
        value: money(revenueDollars),
        sub: `${data.totals.activeSubscriptionsCount || 0} active subs`,
        icon: DollarSign,
        color: "text-success",
      },
      {
        label: "LLM Requests",
        value: compactNumber(data.totals.llmRequests),
        sub: `${money(data.totals.tokenCost)} est. cost`,
        icon: Cpu,
        color: "text-primary",
      },
      {
        label: "Tokens Consumed",
        value: compactNumber(data.totals.tokensIn + data.totals.tokensOut),
        sub: `${data.totals.teams.toLocaleString()} teams`,
        icon: Activity,
        color: "text-warning",
      },
      {
        label: "Active API Keys",
        value: `${data.totals.activeApiKeys}/${data.totals.apiKeys}`,
        sub: "across all workspaces",
        icon: KeyRound,
        color: "text-primary",
      },
      {
        label: "Job Queue Health",
        value: `${data.totals.completedJobsCount || 0} ok`,
        sub: data.totals.failedJobsCount ? `${data.totals.failedJobsCount} failed` : "0 failures",
        icon: data.totals.failedJobsCount ? AlertTriangle : CheckCircle2,
        color: data.totals.failedJobsCount ? "text-destructive" : "text-success",
      },
    ];
  }, [data, range]);

  const filteredUsers = useMemo(() => {
    if (!data?.users) return [];
    if (!searchFilter.trim()) return data.users;
    const q = searchFilter.toLowerCase();
    return data.users.filter(
      (u) =>
        u.email.toLowerCase().includes(q) ||
        (u.name && u.name.toLowerCase().includes(q)) ||
        u.role.toLowerCase().includes(q)
    );
  }, [data?.users, searchFilter]);

  return (
    <div className="min-h-screen bg-background p-6 text-foreground">
      <div className="mx-auto max-w-7xl space-y-6">
        {/* Security & Access Banner */}
        <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full border border-warning/30 bg-warning/10 px-2.5 py-0.5 text-xs font-semibold text-warning">
                <Lock className="h-3 w-3" />
                INTERNAL ONLY · APP OWNER
              </span>
              <span className="text-xs text-muted-foreground">Restricted System Administration</span>
            </div>
            <SectionHeader
              title="Platform Administration Command Center"
              subtitle="Global cross-tenant analytics: User Activity, Token Consumption, Invoices, API Traffic & Service Health"
            />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {["7d", "30d", "90d"].map((value) => (
              <Button
                key={value}
                size="sm"
                variant={range === value ? "default" : "outline"}
                onClick={() => setRange(value)}
              >
                {rangeLabels[value]}
              </Button>
            ))}
            <Button size="sm" variant="outline" onClick={() => load(range)} disabled={loading}>
              <RefreshCw className={`mr-2 h-4 w-4 ${loading ? "animate-spin" : ""}`} />
              Refresh
            </Button>
            <Button size="sm" variant="outline" onClick={logout}>
              <LogOut className="mr-2 h-4 w-4" />
              Log out
            </Button>
          </div>
        </div>

        {/* Global Executive Metric Cards */}
        {loading && !data && (
          <GlassCard className="p-8 text-center text-muted-foreground">Loading platform telemetry...</GlassCard>
        )}
        {!loading && error && (
          <GlassCard className="border-destructive/30 bg-destructive/10 p-6 text-destructive">
            Failed to load admin overview: {error}
          </GlassCard>
        )}

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground">
          <span>More tools (need your regular sign-in as a system admin):</span>
          {ADMIN_TOOLS.map((tool) => (
            <a key={tool.href} href={tool.href} className="text-primary hover:underline">
              {tool.label}
            </a>
          ))}
        </div>

        {redisNotice(redis) && (
          <button
            type="button"
            onClick={() => setActiveTab("health")}
            className="flex w-full items-center gap-2 rounded-lg border border-warning/30 bg-warning/10 p-3 text-left text-xs text-warning"
          >
            <AlertTriangle className="h-4 w-4 shrink-0" />
            {redisNotice(redis)} Manage it under Outages &amp; Job Health.
          </button>
        )}

        {data && (
          <>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6">
              {summary.map((item) => (
                <GlassCard key={item.label} className="p-4">
                  <div className="flex items-start justify-between">
                    <div>
                      <p className="text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
                        {item.label}
                      </p>
                      <p className="mt-1 text-2xl font-bold text-foreground">{item.value}</p>
                      <p className="mt-1 text-xs text-muted-foreground">{item.sub}</p>
                    </div>
                    <item.icon className={`h-5 w-5 ${item.color}`} />
                  </div>
                </GlassCard>
              ))}
            </div>

            {/* Navigation Tabs */}
            <div className="flex flex-wrap items-center gap-1 border-b border-border pb-2">
              <TabButton
                active={activeTab === "activity"}
                onClick={() => setActiveTab("activity")}
                icon={Users}
                label="User Activity & Telemetry"
                badge={data.users.length}
              />
              <TabButton
                active={activeTab === "usage"}
                onClick={() => setActiveTab("usage")}
                icon={Zap}
                label="Resource Usage & LLM Costs"
              />
              <TabButton
                active={activeTab === "billing"}
                onClick={() => setActiveTab("billing")}
                icon={CreditCard}
                label="Billing & Subscriptions"
                badge={data.billing?.subscriptions.length}
              />
              <TabButton
                active={activeTab === "api"}
                onClick={() => setActiveTab("api")}
                icon={Layers}
                label="API Calls & Workspaces"
                badge={data.teams.length}
              />
              <TabButton
                active={activeTab === "health"}
                onClick={() => setActiveTab("health")}
                icon={Server}
                label="Outages & Job Health"
                badge={data.totals.failedJobsCount ? `${data.totals.failedJobsCount} err` : undefined}
                badgeColor={data.totals.failedJobsCount ? "bg-chart-4/20 text-destructive" : undefined}
              />
              <TabButton
                active={activeTab === "serverErrors"}
                onClick={() => setActiveTab("serverErrors")}
                icon={AlertTriangle}
                label="Server Errors"
              />
              <TabButton
                active={activeTab === "enquiries"}
                onClick={() => setActiveTab("enquiries")}
                icon={Inbox}
                label="Enquiries"
              />
              <TabButton
                active={activeTab === "applications"}
                onClick={() => setActiveTab("applications")}
                icon={Briefcase}
                label="Job Applications"
              />
              <TabButton
                active={activeTab === "partners"}
                onClick={() => setActiveTab("partners")}
                icon={Handshake}
                label="Partners"
              />
              <TabButton
                active={activeTab === "features"}
                onClick={() => setActiveTab("features")}
                icon={Layers}
                label="Features & Teams"
              />
              <TabButton active={activeTab === "sending"} onClick={() => setActiveTab("sending")} icon={Layers} label="Sending" />
              <TabButton
                active={activeTab === "placement"}
                onClick={() => setActiveTab("placement")}
                icon={Inbox}
                label="Placement Test Inboxes"
              />
              <TabButton
                active={activeTab === "searchReport"}
                onClick={() => setActiveTab("searchReport")}
                icon={Search}
                label="Search Report"
              />
              <TabButton
                active={activeTab === "auditLog"}
                onClick={() => setActiveTab("auditLog")}
                icon={History}
                label="Superadmin Activity Log"
              />
            </div>

            {/* TAB 1: User Activity & Telemetry */}
            {activeTab === "activity" && (
              <div className="space-y-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div className="flex items-center gap-2">
                    <input
                      type="text"
                      placeholder="Search users by email, name, role..."
                      value={searchFilter}
                      onChange={(e) => setSearchFilter(e.target.value)}
                      className="w-72 rounded-lg border border-border bg-muted px-3 py-1.5 text-xs text-foreground placeholder-muted-foreground focus:border-primary/30 focus:outline-none"
                    />
                    <span className="text-xs text-muted-foreground">
                      Showing {filteredUsers.length} of {data.users.length} users · click a row for full detail
                    </span>
                  </div>
                </div>

                <GlassCard className="overflow-hidden p-0">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-border bg-muted text-muted-foreground">
                        <tr>
                          <th className="py-3 px-4">User</th>
                          <th className="py-3 px-4">Role</th>
                          <th className="py-3 px-4 text-center">Workspaces</th>
                          <th className="py-3 px-4 text-right">Credits Balance</th>
                          <th className="py-3 px-4 text-right">Credits Spent</th>
                          <th className="py-3 px-4 text-right">LLM Calls</th>
                          <th className="py-3 px-4 text-right">Est. Cost</th>
                          <th className="py-3 px-4 text-center">Attribution</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border text-foreground">
                        {filteredUsers.slice(0, 50).map((user) => (
                          <tr
                            key={user.id}
                            className="hover:bg-muted cursor-pointer"
                            onClick={() => openUserDetail(user.id)}
                          >
                            <td className="py-3 px-4">
                              <div className="font-semibold text-foreground">{user.name || "Unnamed User"}</div>
                              <div className="text-muted-foreground">{user.email}</div>
                              <div className="text-[10px] text-muted-foreground font-mono">{user.id}</div>
                            </td>
                            <td className="py-3 px-4">
                              <span className="rounded bg-muted px-2 py-0.5 font-medium text-foreground">
                                {user.enterpriseRole || user.role}
                              </span>
                              {user.suspendedAt && (
                                <span className="ml-1 rounded bg-chart-4/10 px-2 py-0.5 font-medium text-destructive">Suspended</span>
                              )}
                            </td>
                            <td className="py-3 px-4 text-center">
                              <span className="rounded-full bg-primary/10 px-2 py-0.5 text-primary">
                                {user.teamCount}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-right font-mono font-medium text-foreground">
                              {user.credits.toLocaleString()}
                            </td>
                            <td className="py-3 px-4 text-right font-mono text-warning">
                              {user.creditsSpent.toLocaleString()}
                            </td>
                            <td className="py-3 px-4 text-right font-mono">{user.llmRequests.toLocaleString()}</td>
                            <td className="py-3 px-4 text-right font-mono font-medium text-success">
                              {money(user.tokenCost)}
                            </td>
                            <td className="py-3 px-4 text-center">
                              <span
                                className={`rounded px-1.5 py-0.5 text-[10px] ${
                                  user.usageAttribution === "user"
                                    ? "bg-success/10 text-success"
                                    : "bg-muted text-muted-foreground"
                                }`}
                              >
                                {user.usageAttribution}
                              </span>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </GlassCard>
              </div>
            )}

            {/* TAB 2: Resource Usage & LLM Costs */}
            {activeTab === "usage" && (
              <div className="grid gap-6 lg:grid-cols-2">
                <GlassCard className="p-5">
                  <div className="mb-4 flex items-center justify-between">
                    <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                      <Cpu className="h-4 w-4 text-primary" />
                      LLM Usage by Provider
                    </h3>
                  </div>
                  <div className="space-y-3">
                    {data.providers.map((p) => (
                      <div
                        key={p.provider}
                        className="flex items-center justify-between rounded-lg border border-border bg-muted p-3"
                      >
                        <div>
                          <p className="font-semibold text-foreground capitalize">{p.provider}</p>
                          <p className="text-xs text-muted-foreground">
                            {compactNumber(p.tokensIn + p.tokensOut)} tokens ({compactNumber(p.tokensIn)} in /{" "}
                            {compactNumber(p.tokensOut)} out)
                          </p>
                        </div>
                        <div className="text-right">
                          <p className="font-bold text-success">{money(p.cost)}</p>
                          <p className="text-xs text-muted-foreground">{p.requests.toLocaleString()} requests</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </GlassCard>

                <GlassCard className="p-5">
                  <div className="mb-4 flex items-center justify-between">
                    <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                      <Zap className="h-4 w-4 text-primary" />
                      Top Models Consumed
                    </h3>
                  </div>
                  <div className="space-y-2">
                    {data.models.map((m) => (
                      <div
                        key={m.model}
                        className="flex items-center justify-between rounded-lg border border-border bg-muted p-2.5 text-xs"
                      >
                        <div>
                          <p className="font-mono text-foreground">{m.model}</p>
                          <p className="text-muted-foreground">{m.requests.toLocaleString()} calls</p>
                        </div>
                        <div className="text-right">
                          <p className="font-mono text-success">{money(m.cost)}</p>
                          <p className="text-muted-foreground">{compactNumber(m.tokensIn + m.tokensOut)} tok</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </GlassCard>
              </div>
            )}

            {/* TAB 3: Billing & Subscriptions */}
            {activeTab === "billing" && (
              <div className="space-y-6">
                <div className="grid gap-4 sm:grid-cols-3">
                  <GlassCard className="p-4">
                    <p className="text-xs uppercase text-muted-foreground">Total Billed In Window</p>
                    <p className="mt-1 text-2xl font-bold text-success">
                      {money((data.billing?.totalRevenueCents || 0) / 100)}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {data.billing?.invoices.length || 0} recorded invoices
                    </p>
                  </GlassCard>
                  <GlassCard className="p-4">
                    <p className="text-xs uppercase text-muted-foreground">Active Subscriptions</p>
                    <p className="mt-1 text-2xl font-bold text-foreground">
                      {data.billing?.subscriptions.filter((s) => s.status === "active").length || 0}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {data.billing?.subscriptions.length || 0} total subscriber accounts
                    </p>
                  </GlassCard>
                  <GlassCard className="p-4">
                    <p className="text-xs uppercase text-muted-foreground">Platform Credits Spent</p>
                    <p className="mt-1 text-2xl font-bold text-warning">
                      {data.totals.creditsSpent.toLocaleString()}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">consumed across all teams</p>
                  </GlassCard>
                </div>

                <div className="grid gap-6 lg:grid-cols-2">
                  <GlassCard className="p-5">
                    <h3 className="mb-3 text-sm font-bold text-foreground flex items-center gap-2">
                      <CreditCard className="h-4 w-4 text-primary" />
                      Active Subscriptions
                    </h3>
                    <div className="space-y-2 text-xs">
                      {(!data.billing?.subscriptions || data.billing.subscriptions.length === 0) && (
                        <p className="text-muted-foreground">No active subscriptions found.</p>
                      )}
                      {data.billing?.subscriptions.map((sub) => (
                        <div
                          key={sub.id}
                          className="flex items-center justify-between rounded-lg border border-border bg-muted p-3"
                        >
                          <div>
                            <p className="font-semibold text-foreground">{sub.userEmail}</p>
                            <p className="text-muted-foreground">
                              Plan: <span className="text-primary">{sub.planName}</span> ({sub.gateway})
                            </p>
                          </div>
                          <div className="text-right">
                            <span
                              className={`rounded px-2 py-0.5 text-[10px] font-semibold uppercase ${
                                sub.status === "active"
                                  ? "bg-success/10 text-success"
                                  : "bg-warning/10 text-warning"
                              }`}
                            >
                              {sub.status}
                            </span>
                            <p className="mt-1 text-[11px] text-muted-foreground">
                              Renews: {new Date(sub.currentPeriodEnd).toLocaleDateString()}
                            </p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </GlassCard>

                  <GlassCard className="p-5">
                    <h3 className="mb-3 text-sm font-bold text-foreground flex items-center gap-2">
                      <Wallet className="h-4 w-4 text-success" />
                      Recent Invoices
                    </h3>
                    <div className="space-y-2 text-xs">
                      {(!data.billing?.invoices || data.billing.invoices.length === 0) && (
                        <p className="text-muted-foreground">No invoices in this time range.</p>
                      )}
                      {data.billing?.invoices.slice(0, 10).map((inv) => (
                        <div
                          key={inv.id}
                          className="flex items-center justify-between rounded-lg border border-border bg-muted p-2.5"
                        >
                          <div>
                            <p className="font-semibold text-foreground">{inv.invoiceNumber}</p>
                            <p className="text-muted-foreground">{inv.description || inv.type}</p>
                          </div>
                          <div className="text-right">
                            <p className="font-mono font-bold text-success">
                              {inv.currency.toUpperCase()} {(inv.amount / 100).toFixed(2)}
                            </p>
                            <p className="text-[10px] text-muted-foreground">{dateLabel(inv.createdAt)}</p>
                          </div>
                        </div>
                      ))}
                    </div>
                  </GlassCard>
                </div>
              </div>
            )}

            {/* TAB 4: API Calls & Workspaces */}
            {activeTab === "api" && (
              <div className="space-y-6">
                <GlassCard className="p-5">
                  <h3 className="mb-3 text-sm font-bold text-foreground flex items-center gap-2">
                    <Database className="h-4 w-4 text-primary" />
                    Workspaces & API Consumption
                  </h3>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-border text-muted-foreground">
                        <tr>
                          <th className="py-2.5 px-3">Workspace</th>
                          <th className="py-2.5 px-3 text-center">Members</th>
                          <th className="py-2.5 px-3 text-center">Leads</th>
                          <th className="py-2.5 px-3 text-center">Campaigns</th>
                          <th className="py-2.5 px-3 text-center">API Keys</th>
                          <th className="py-2.5 px-3 text-right">LLM Requests</th>
                          <th className="py-2.5 px-3 text-right">Token Cost</th>
                          <th className="py-2.5 px-3 text-right">Credits Spent</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border text-foreground">
                        {data.teams.map((t) => (
                          <tr key={t.id} className="hover:bg-muted">
                            <td className="py-2.5 px-3">
                              <div className="font-semibold text-foreground">{t.name}</div>
                              <div className="font-mono text-[10px] text-muted-foreground">{t.id}</div>
                            </td>
                            <td className="py-2.5 px-3 text-center">{t.memberCount}</td>
                            <td className="py-2.5 px-3 text-center">{t.leadCount}</td>
                            <td className="py-2.5 px-3 text-center">{t.campaignCount}</td>
                            <td className="py-2.5 px-3 text-center">
                              <span className="font-mono">{t.activeApiKeyCount}/{t.apiKeyCount}</span>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono">{t.llmRequests.toLocaleString()}</td>
                            <td className="py-2.5 px-3 text-right font-mono text-success">{money(t.tokenCost)}</td>
                            <td className="py-2.5 px-3 text-right font-mono text-warning">{t.creditsSpent.toLocaleString()}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </GlassCard>
              </div>
            )}

            {/* TAB 5: Outages, Service Health & Job Failures */}
            {activeTab === "health" && (
              <div className="space-y-6">
                <RedisCard status={redis} error={redisError} saving={redisSaving} onToggle={(enabled) => void toggleRedis(enabled)} />
                <BannerCard onLoggedOut={onLoggedOut} />

                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
                  <SystemTiles system={data.system} />
                  <GlassCard
                    className={`p-4 ${
                      !data.netjanaIntel || data.netjanaIntel.signalsInWindow === 0
                        ? "border-warning/20 bg-warning/5"
                        : "border-success/20 bg-success/5"
                    }`}
                  >
                    <p className="text-xs uppercase text-muted-foreground">Netjana Intel Webhook</p>
                    <p
                      className={`mt-1 text-lg font-bold flex items-center gap-1.5 ${
                        !data.netjanaIntel || data.netjanaIntel.signalsInWindow === 0 ? "text-warning" : "text-success"
                      }`}
                    >
                      {!data.netjanaIntel || data.netjanaIntel.signalsInWindow === 0 ? (
                        <AlertTriangle className="h-4 w-4" />
                      ) : (
                        <CheckCircle2 className="h-4 w-4" />
                      )}
                      {data.netjanaIntel?.signalsInWindow ?? 0} signals in {range}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {data.netjanaIntel?.warmSignalsInWindow ?? 0} warm ·{" "}
                      {data.netjanaIntel?.signatureEnforced ? "HMAC enforced" : "HMAC not configured (fail-open)"}
                    </p>
                    <p className="mt-0.5 text-[10px] text-muted-foreground">
                      Last received: {dateLabel(data.netjanaIntel?.lastReceivedAt)}
                    </p>
                  </GlassCard>
                  <GlassCard className={`p-4 ${data.totals.failedJobsCount ? "border-chart-4/30 bg-chart-4/10" : "border-border"}`}>
                    <p className="text-xs uppercase text-muted-foreground">Dead-lettered jobs</p>
                    <p className={`mt-1 text-lg font-bold ${data.totals.failedJobsCount ? "text-destructive" : "text-foreground"}`}>
                      {data.totals.failedJobsCount || 0} in {range}
                    </p>
                  </GlassCard>
                </div>

                <div className="grid gap-4 sm:grid-cols-3">
                  <GlassCard className="p-4">
                    <p className="text-xs uppercase text-muted-foreground">Database Size (Supabase)</p>
                    <p className="mt-1 text-lg font-bold text-foreground">
                      {data.infra ? formatBytes(data.infra.database.sizeBytes) : "-"}
                    </p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {data.infra
                        ? `${compactNumber(data.infra.database.rowCounts.leads)} leads · ${compactNumber(
                            data.infra.database.rowCounts.campaigns
                          )} campaigns · ${compactNumber(data.infra.database.rowCounts.emails)} emails · ${compactNumber(
                            data.infra.database.rowCounts.llmUsageLogs
                          )} LLM logs`
                        : "Not available"}
                    </p>
                  </GlassCard>
                  <GlassCard className={`p-4 ${data.infra?.resend.configured ? "border-success/20 bg-success/5" : "border-border"}`}>
                    <p className="text-xs uppercase text-muted-foreground">Resend (Email)</p>
                    <p className={`mt-1 text-lg font-bold ${data.infra?.resend.configured ? "text-success" : "text-muted-foreground"}`}>
                      {data.infra?.resend.configured ? "Configured" : "Not configured"}
                    </p>
                  </GlassCard>
                  <GlassCard className={`p-4 ${data.infra?.render.configured ? "border-success/20 bg-success/5" : "border-border"}`}>
                    <p className="text-xs uppercase text-muted-foreground">Render API</p>
                    <p className={`mt-1 text-lg font-bold ${data.infra?.render.configured ? "text-success" : "text-muted-foreground"}`}>
                      {data.infra?.render.configured ? "Configured" : "Not configured"}
                    </p>
                  </GlassCard>
                </div>

                <div className="grid gap-6 lg:grid-cols-2">
                  <GlassCard className="p-5">
                    <h3 className="mb-3 text-sm font-bold text-foreground flex items-center gap-2">
                      <AlertTriangle className="h-4 w-4 text-destructive" />
                      Dead-lettered jobs
                    </h3>
                    <div className="space-y-2 text-xs">
                      {(!data.jobHealth?.recentFailed || data.jobHealth.recentFailed.length === 0) && (
                        <p className="text-muted-foreground">No dead-lettered jobs in this window.</p>
                      )}
                      {data.jobHealth?.recentFailed.map((job) => (
                        <div
                          key={job.id}
                          className="rounded-lg border border-chart-4/20 bg-chart-4/5 p-3"
                        >
                          <div className="flex items-center justify-between">
                            <span className="font-semibold text-destructive">{job.type}</span>
                            <span className="text-[10px] text-muted-foreground">{dateLabel(job.createdAt)}</span>
                          </div>
                          <p className="mt-1 font-mono text-[11px] text-destructive">{job.error || "Unknown error"}</p>
                          <div className="mt-1 flex items-center justify-between gap-2">
                            <p className="text-[10px] text-muted-foreground">
                              Attempts: {job.attempts} · Team: {job.teamId || "None"}
                            </p>
                            {replayed[job.id] ? (
                              <span className="text-[10px] text-success">{replayed[job.id]}</span>
                            ) : (
                              <Button size="sm" variant="outline" className="h-6 px-2 text-[11px]" onClick={() => void replayJob(job.id)}>
                                Replay
                              </Button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </GlassCard>

                  <GlassCard className="p-5">
                    <h3 className="mb-3 text-sm font-bold text-foreground flex items-center gap-2">
                      <Shield className="h-4 w-4 text-warning" />
                      Recent System Events & Outage Logs
                    </h3>
                    <div className="space-y-2 text-xs">
                      {(!data.outages?.recentEvents || data.outages.recentEvents.length === 0) && (
                        <p className="text-muted-foreground">No critical outage events logged in this window.</p>
                      )}
                      {data.outages?.recentEvents.map((evt) => (
                        <div
                          key={evt.id}
                          className="flex items-center justify-between rounded-lg border border-border bg-muted p-2.5"
                        >
                          <div>
                            <span className="font-semibold text-foreground">{evt.name}</span>
                            <span className="ml-2 rounded bg-muted px-1.5 py-0.5 text-[10px] text-muted-foreground">
                              {evt.type}
                            </span>
                          </div>
                          <span className="text-[10px] text-muted-foreground">{dateLabel(evt.timestamp)}</span>
                        </div>
                      ))}
                    </div>
                  </GlassCard>
                </div>
              </div>
            )}

            {/* TAB 6: Superadmin Activity Log */}
            {activeTab === "serverErrors" && <ServerErrorsTab onLoggedOut={onLoggedOut} />}
            {activeTab === "enquiries" && <EnquiriesTab onLoggedOut={onLoggedOut} />}
            {activeTab === "searchReport" && <SearchReportTab onLoggedOut={onLoggedOut} />}
            {activeTab === "applications" && <ApplicationsTab onLoggedOut={onLoggedOut} />}
            {activeTab === "partners" && <PartnersTab onLoggedOut={onLoggedOut} />}

            {activeTab === "features" && <FeaturesTab teams={data.teams} onLoggedOut={onLoggedOut} />}
            {activeTab === "placement" && <PlacementInboxesTab />}

            {activeTab === "sending" && <SendingTab onLoggedOut={onLoggedOut} />}

            {activeTab === "auditLog" && (
              <GlassCard className="overflow-hidden p-0">
                <div className="p-4 border-b border-border">
                  <h3 className="text-sm font-bold text-foreground flex items-center gap-2">
                    <History className="h-4 w-4 text-primary" />
                    Superadmin Login &amp; Access History
                  </h3>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Every superadmin login, failed login, and dashboard view - logged for accountability since this
                    surface can see every tenant's data.
                  </p>
                </div>
                {auditLoading && <p className="p-4 text-xs text-muted-foreground">Loading...</p>}
                {!auditLoading && auditEntries.length === 0 && (
                  <p className="p-4 text-xs text-muted-foreground">No superadmin activity recorded yet.</p>
                )}
                {!auditLoading && auditEntries.length > 0 && (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-border bg-muted text-muted-foreground">
                        <tr>
                          <th className="py-2.5 px-4">When</th>
                          <th className="py-2.5 px-4">Action</th>
                          <th className="py-2.5 px-4">Superadmin</th>
                          <th className="py-2.5 px-4">IP</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border text-foreground">
                        {auditEntries.map((entry) => (
                          <tr key={entry.id}>
                            <td className="py-2 px-4 text-muted-foreground">{dateLabel(entry.createdAt)}</td>
                            <td className="py-2 px-4">
                              <span
                                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                  entry.action === "LOGIN_FAILED"
                                    ? "bg-chart-4/10 text-destructive"
                                    : "bg-success/10 text-success"
                                }`}
                              >
                                {entry.action}
                              </span>
                            </td>
                            <td className="py-2 px-4">{entry.user?.email || "Unknown"}</td>
                            <td className="py-2 px-4 font-mono text-muted-foreground">{entry.ipAddress || "-"}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </GlassCard>
            )}
          </>
        )}
      </div>

      {selectedUserId && (
        <UserDetailModal
          loading={userDetailLoading}
          error={userDetailError}
          detail={userDetail}
          onClose={() => setSelectedUserId(null)}
          onChanged={() => {
            if (selectedUserId) void openUserDetail(selectedUserId);
            void load(range);
          }}
          onLoggedOut={onLoggedOut}
        />
      )}
      <ConfirmHost />
    </div>
  );
}

function UserDetailModal({
  loading,
  error,
  detail,
  onClose,
  onChanged,
  onLoggedOut,
}: {
  loading: boolean;
  error: string | null;
  detail: UserDetail | null;
  onClose: () => void;
  onChanged: () => void;
  onLoggedOut: () => void;
}) {
  const dialogRef = useDialogA11y<HTMLDivElement>(true, onClose);
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-foreground/60 p-4" onClick={onClose}>
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-label="User detail"
        className="glass w-full max-w-2xl max-h-[85vh] overflow-y-auto p-6"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-start justify-between">
          <div>
            <h3 className="text-base font-bold text-foreground">{detail?.name || detail?.email || "User detail"}</h3>
            {detail && <p className="text-xs text-muted-foreground">{detail.email}</p>}
          </div>
          <button onClick={onClose} className="rounded-full p-1 text-muted-foreground hover:bg-muted">
            <X className="h-4 w-4" />
          </button>
        </div>

        {loading && <p className="text-xs text-muted-foreground">Loading...</p>}
        {error && <p className="text-xs text-destructive">Failed to load: {error}</p>}

        {detail && (
          <div className="space-y-5">
            <UserControls key={`${detail.id}:${detail.enterpriseRole}:${detail.suspendedAt ?? ""}`} user={detail} onChanged={onChanged} onLoggedOut={onLoggedOut} />
            <PlanOverride userId={detail.id} subscription={detail.subscription} onChanged={onChanged} onLoggedOut={onLoggedOut} />

            <div className="grid grid-cols-2 gap-3 text-xs sm:grid-cols-4">
              <div className="rounded-lg border border-border bg-muted p-2.5">
                <p className="text-muted-foreground uppercase text-[10px]">Role</p>
                <p className="font-semibold text-foreground">{detail.enterpriseRole}</p>
              </div>
              <div className="rounded-lg border border-border bg-muted p-2.5">
                <p className="text-muted-foreground uppercase text-[10px]">Credits</p>
                <p className="font-semibold text-foreground">{detail.credits.toLocaleString()}</p>
              </div>
              <div className="rounded-lg border border-border bg-muted p-2.5">
                <p className="text-muted-foreground uppercase text-[10px]">Joined</p>
                <p className="font-semibold text-foreground">{dateLabel(detail.createdAt)}</p>
              </div>
              <div className="rounded-lg border border-border bg-muted p-2.5">
                <p className="text-muted-foreground uppercase text-[10px]">Teams</p>
                <p className="font-semibold text-foreground">{detail.teams.length}</p>
              </div>
            </div>

            <div>
              <h4 className="mb-2 text-xs font-bold uppercase text-muted-foreground">Billing</h4>
              {detail.subscription ? (
                <div className="rounded-lg border border-border bg-muted p-3 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-foreground">
                      {detail.subscription.planName} ({detail.subscription.gateway})
                    </span>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${
                        detail.subscription.pastDue ? "bg-chart-4/10 text-destructive" : "bg-success/10 text-success"
                      }`}
                    >
                      {detail.subscription.pastDue ? "past due" : detail.subscription.status}
                    </span>
                  </div>
                  <p className="mt-1 text-muted-foreground">
                    Renews {new Date(detail.subscription.currentPeriodEnd).toLocaleDateString()}
                  </p>
                  <p className="mt-2 text-[10px] text-muted-foreground">
                    "Dues" isn't a modeled concept yet - invoices only ever record paid/refunded, never
                    failed/overdue - so "past due" here is a best-effort read of the renewal date, not an owed amount.
                  </p>
                </div>
              ) : (
                <p className="text-xs text-muted-foreground">No subscription on file.</p>
              )}
              {detail.invoices.length > 0 && (
                <div className="mt-2 space-y-1.5">
                  {detail.invoices.slice(0, 5).map((inv) => (
                    <div key={inv.id} className="flex items-center justify-between text-[11px] text-muted-foreground">
                      <span>{inv.invoiceNumber} · {inv.description}</span>
                      <span className="font-mono text-foreground">
                        {inv.currency.toUpperCase()} {(inv.amount / 100).toFixed(2)} · {inv.status}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <h4 className="mb-2 text-xs font-bold uppercase text-muted-foreground">
                LLM Usage ({detail.llmUsage.byProvider.reduce((s, p) => s + p.requests, 0)} requests)
              </h4>
              {detail.llmUsage.byProvider.length === 0 ? (
                <p className="text-xs text-muted-foreground">No LLM usage attributed to this user in this window.</p>
              ) : (
                <div className="space-y-1.5">
                  {detail.llmUsage.byProvider.map((p) => (
                    <div key={p.provider} className="flex items-center justify-between text-[11px]">
                      <span className="capitalize text-foreground">{p.provider}</span>
                      <span className="font-mono text-muted-foreground">
                        {p.requests} req · {money(p.cost)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div>
              <h4 className="mb-2 text-xs font-bold uppercase text-muted-foreground">Teams</h4>
              <div className="space-y-1.5">
                {detail.teams.map((t) => (
                  <div key={t.id} className="flex items-center justify-between text-[11px]">
                    <span className="text-foreground">{t.name}</span>
                    <span className="text-muted-foreground">{t.role} · {t.status}</span>
                  </div>
                ))}
              </div>
            </div>

            {detail.auditLog.length > 0 && (
              <div>
                <h4 className="mb-2 text-xs font-bold uppercase text-muted-foreground">Recent Actions</h4>
                <div className="space-y-1.5">
                  {detail.auditLog.slice(0, 8).map((a) => (
                    <div key={a.id} className="flex items-center justify-between text-[11px] text-muted-foreground">
                      <span>{a.action} · {a.entity}</span>
                      <span>{dateLabel(a.createdAt)}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function TabButton({
  active,
  onClick,
  icon: Icon,
  label,
  badge,
  badgeColor = "bg-muted text-foreground",
}: {
  active: boolean;
  onClick: () => void;
  icon: typeof Users;
  label: string;
  badge?: number | string | undefined;
  badgeColor?: string | undefined;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={`flex items-center gap-2 rounded-lg px-3.5 py-2 text-xs font-semibold transition ${
        active
          ? "bg-primary/10 text-primary border border-primary/30"
          : "text-muted-foreground hover:bg-card border border-input hover:text-foreground"
      }`}
    >
      <Icon className="h-4 w-4" />
      <span>{label}</span>
      {badge !== undefined && (
        <span className={`rounded-full px-1.5 py-0.2 text-[10px] ${badgeColor}`}>
          {badge}
        </span>
      )}
    </button>
  );
}
