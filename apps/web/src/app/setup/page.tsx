"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import useSWR from "swr";
import {
  AlertTriangle,
  Bell,
  Bot,
  Building2,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Circle,
  Copy,
  CreditCard,
  ExternalLink,
  Facebook,
  FileText,
  Globe,
  LayoutGrid,
  Linkedin,
  Loader2,
  Mail,
  MessageSquare,
  Palette,
  RefreshCw,
  ShieldCheck,
  Target,
  User,
  UserPlus,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import { PRODUCT_FLAGS } from "@/lib/productFlags";
import { useLiveFeatureKeys } from "@/components/dashboard/SectionTabs";
import { hasDataResponsibilityAck, nextStepId, previousStepId, readOutreachMode, visibleStepIds, type OutreachMode, type SetupFlow } from "@/lib/setupSteps";
import NotificationSettings from "@/components/dashboard/settings/NotificationSettings";
import { WabaSetupCard, type WabaSettings } from "@/components/whatsapp/WabaSetupCard";
import { getBrowserApiBase, getBrowserApiUrl } from "@/lib/api/browserBase";
import { STORE_URL } from "@/lib/extensionIds";
import { domainOfEmail, presetForHost, SMTP_PRESETS } from "@/lib/smtpPresets";
import DomainsStep from "@/components/setup/DomainsStep";
import EdgeNodePairingSection from "@/components/setup/EdgeNodePairingSection";
import AiMaskingSection from "@/components/setup/AiMaskingSection";
import WebsiteScanStep, { websiteScanPayload } from "@/components/setup/WebsiteScanStep";
import { takeGoogleReturn, type GoogleReturn } from "@/lib/googleReturn";
import { HourglassBuddy } from "@/components/setup/HourglassBuddy";
import { SetupIntro } from "@/components/setup/SetupIntro";

type SetupStatus = {
  teamId: string;
  userId: string;
  hasAccount: boolean;
  isEmailVerified: boolean;
  brandingComplete: boolean;
  hasSmtpConfig: boolean;
  canSendEmail: boolean;
  hasCustomSender: boolean;
  hasLinkedInSession: boolean;
  extensionApiBase: string;
  emailVoiceComplete: boolean;
  hasGeminiKey: boolean;
  leadCount: number;
  leadsWithEmail: number;
  campaignCount: number;
  uploadedDocCount: number;
  teamCredits: number;
  hasWhatsApp: boolean;
  edgeNodeOptional: boolean;
  edgeNodeStatus: "UP" | "DOWN" | "NOT_CONFIGURED";
  edgeNodeMessage: string;
  edgeNodePaired: boolean;
  edgeNodePairingStatus: string;
  edgeNodePurchased: boolean;
  edgeNodeEndsAt: string | null;
  aiMaskingEndsAt: string | null;
  aiMaskingPurchased: boolean;
  maskAiPersonalData: boolean;
  readyToLaunch: boolean;
  completionPercent: number;
  teamName: string;
  branding: any;
  aiConfig: any;
};

type Mailbox = {
  id: string;
  email: string;
  displayName?: string | null;
  provider?: string;
  status: string;
  dailyLimit: number;
  sentToday: number;
  minDelaySeconds: number;
  isWarmingUp: boolean;
  warmupDay: number;
  replyCount: number;
  bounceCount: number;
  lastSyncAt?: string | null;
  metadata?: { inboundDomain?: string | null } | null;
};

type DomainCheckResult = {
  domain: string;
  selector?: string;
  status: "VERIFIED" | "MISSING";
  missing: string[];
  records: Record<string, { status: "VERIFIED" | "MISSING"; host: string; values: string[]; type?: string; hint?: string; expected?: string }>;
};

const STEPS = [
  { id: 1, title: "Launch Brief", icon: Users, description: "Tell us who you're reaching out for, and confirm account access." },
  { id: 2, title: "Workspace Identity", icon: Palette, description: "Set the brand details used in outreach, approvals, and meeting assets." },
  { id: 15, title: "Scan Your Website", icon: Globe, description: "Let us read your website and draft who you sell to and what to say. Optional." },
  { id: 3, title: "Sending Mailbox", icon: Mail, description: "Choose how outreach gets sent: Google Workspace, Microsoft 365, SMTP, or Resend." },
  { id: 4, title: "Outreach Connectors", icon: Linkedin, description: "See which outreach channels you can connect: email, LinkedIn, Meta and WhatsApp." },
  { id: 5, title: "Message Voice", icon: MessageSquare, description: "Define tone, greeting, signoff, and review guidance for generated drafts." },
  { id: 6, title: "AI Drafting", icon: Bot, description: "Add the provider key used for draft preparation and enrichment support." },
  { id: 7, title: "Lead Inputs", icon: Users, description: "Import the reachable segment for review-ready campaign work." },
  { id: 8, title: "Campaign Plan", icon: Target, description: "Create the first workflow so leads, copy, and approvals have a place to land." },
  { id: 9, title: "Meeting Assets", icon: FileText, description: "Add calendar and proof links that support human-approved follow-up." },
  { id: 10, title: "Commercial Readiness", icon: CreditCard, description: "Confirm credits or billing before chargeable execution starts." },
  { id: 11, title: "Handoffs", icon: LayoutGrid, description: "Review optional infrastructure and handoff integrations." },
  { id: 12, title: "Notifications", icon: Bell, description: "Choose which email and in-app alerts your team receives." },
  { id: 13, title: "Invite Your Team", icon: UserPlus, description: "Add teammates now so they can start working the moment their invite lands." },
  { id: 14, title: "Test Your Domains", icon: ShieldCheck, description: "Check your email and landing page DNS now, so problems show up before your first send." },
];

const inputClass = "w-full rounded-lg border border-foreground/10 bg-background/70 px-3 py-2.5 text-sm text-foreground outline-none transition focus:border-primary/70";
const labelClass = "mb-2 block text-xs font-semibold uppercase tracking-wide text-muted-foreground";
const panelClass = "rounded-lg border border-foreground/10 bg-background/60 p-5";

const ownerOf = (status: SetupStatus) => `${status.teamId}:${status.userId}`;

export default function SetupWizardPage() {
  const router = useRouter();
  const [status, setStatus] = useState<SetupStatus | null>(null);
  const [mailboxes, setMailboxes] = useState<Mailbox[]>([]);
  const [activeStep, setActiveStep] = useState(1);
  // Quick start (4 steps to a first draft) unless the page was opened on a specific step or with ?flow=full.
  const [flow, setFlow] = useState<SetupFlow>("quick");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [mailboxLoading, setMailboxLoading] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionMessage, setActionMessage] = useState<string | null>(null);
  const [domainCheck, setDomainCheck] = useState<DomainCheckResult | null>(null);
  const [formData, setFormData] = useState<any>({});
  // Kept for the page's life: React may run the load effect twice, and the saved scan can be taken only once.
  const googleReturn = useRef<GoogleReturn | null>(null);
  const apiBase = getBrowserApiBase().replace(/\/$/, "");

  const completion = Math.max(0, Math.min(100, status?.completionPercent ?? 0));
  const connectedMailboxes = mailboxes.filter((mailbox) => mailbox.status === "CONNECTED").length;
  const outreachMode: OutreachMode | null = formData.step1?.outreachMode ?? null;
  const visibleIds = visibleStepIds(STEPS.map((step) => step.id), outreachMode, flow);
  const visibleSteps = STEPS.filter((step) => visibleIds.includes(step.id));

  const stepComplete = useMemo(() => {
    if (!status) return () => false;
    return (stepId: number) => {
      if (stepId === 1) return status.hasAccount && status.isEmailVerified && !!readOutreachMode(status.aiConfig) && hasDataResponsibilityAck(status.aiConfig);
      if (stepId === 2) return status.brandingComplete;
      if (stepId === 3) return status.canSendEmail || connectedMailboxes > 0;
      if (stepId === 4) return true;
      if (stepId === 5) return status.emailVoiceComplete;
      if (stepId === 6) return status.hasGeminiKey;
      if (stepId === 7) return status.leadCount > 0;
      if (stepId === 8) return status.campaignCount > 0;
      if (stepId === 9) return status.uploadedDocCount > 0;
      if (stepId === 10) return status.teamCredits > 0;
      if (stepId === 11) return PRODUCT_FLAGS.emailFirstBeta || status.hasWhatsApp;
      if (stepId === 12) return true;
      if (stepId === 13) return true;
      if (stepId === 14) return true;
      if (stepId === 15) return !!(status.aiConfig as { companyProfile?: unknown } | null)?.companyProfile;
      return false;
    };
  }, [status, connectedMailboxes]);

  async function loadStatus() {
    setLoadError(null);
    try {
      const res = await fetch(`${apiBase}/setup/status`, { cache: "no-store" });
      const data = await readJson(res);
      setStatus(data);
      setFormData({
        step1: { outreachMode: readOutreachMode(data.aiConfig), acknowledgedDataResponsibility: hasDataResponsibilityAck(data.aiConfig) },
        step2: {
          companyName: data.teamName || "",
          logoUrl: data.branding?.logoUrl || "",
          primaryColor: data.branding?.primaryColor || "#5C1A2B",
          accentColor: data.branding?.accentColor || "#C2A36B",
          portalTitle: data.branding?.portalTitle || "",
          guidelinesUrl: data.branding?.guidelinesUrl || "",
        },
        step3: {
          provider: "SMTP",
          host: data.aiConfig?.smtpConfig?.host || "smtp.gmail.com",
          port: data.aiConfig?.smtpConfig?.port || 587,
          secure: data.aiConfig?.smtpConfig?.secure || false,
          user: data.aiConfig?.smtpConfig?.user || "",
          password: "",
          fromName: data.aiConfig?.smtpConfig?.fromName || data.teamName || "",
          fromEmail: data.aiConfig?.smtpConfig?.fromEmail || data.aiConfig?.smtpConfig?.user || "",
          domain: data.aiConfig?.smtpConfig?.fromEmail?.split("@")[1] || "",
          selector: "google",
          resendApiKey: "",
          resendFromName: data.teamName || "",
          resendEmail: "",
          resendInboundDomain: "",
          resendWebhookSecret: "",
        },
        step5: {
          tone: data.aiConfig?.tone || "Professional",
          voice: data.aiConfig?.voice || "",
          formulation: data.aiConfig?.formulation || "Problem-Solution",
          constraints: data.aiConfig?.constraints || "",
          emailSignature: data.aiConfig?.emailSignature || "",
          greetingStyle: data.aiConfig?.greetingStyle || "Hi {firstName},",
          signOff: data.aiConfig?.signOff || "Best regards,",
        },
        step6: { geminiKey: data.aiConfig?.apiKey || "" },
        step15: { url: data.aiConfig?.companyProfile?.sourceUrl || "", profile: null, createIcp: false },
        step9: {
          calendarLink: data.aiConfig?.calendarLink || "",
          demoUrl: data.aiConfig?.mediaKit?.demoUrl || "",
        },
      });
      return data;
    } catch (error) {
      setStatus(null);
      setLoadError(error instanceof Error ? error.message : "Unable to load setup.");
      return null;
    }
  }

  async function loadMailboxes() {
    setMailboxLoading(true);
    try {
      const res = await fetch(`${apiBase}/integrations/google/mailboxes`, { cache: "no-store" });
      if (res.status === 401 || res.status === 403) return [];
      const data = await readJson(res);
      const list = Array.isArray(data.mailboxes) ? data.mailboxes : [];
      setMailboxes(list);
      return list;
    } catch {
      setMailboxes([]);
      return [];
    } finally {
      setMailboxLoading(false);
    }
  }

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const requestedStep = Number(params.get("step"));
    if (requestedStep >= 1 && requestedStep <= STEPS.length) setActiveStep(requestedStep);
    if (params.get("googleMailbox") === "connected") setActiveStep(3);
    // A deep link to a step (or coming back from connecting a mailbox) needs the full list.
    if (params.get("flow") === "full" || requestedStep >= 1 || params.get("googleMailbox")) setFlow("full");
    // Back from picking Google search terms: carry on in the website scan, where the user left.
    googleReturn.current ??= takeGoogleReturn();
    const back = googleReturn.current;
    if (back) {
      setActiveStep(15);
      setFlow("full");
    }

    // The Google signIn callback creates the user/team row synchronously
    // before any session is issued (see syncGoogleUserToApp), so unlike the
    // old Clerk flow there's no async-webhook race to guard against here.
    Promise.all([loadStatus(), loadMailboxes()])
      .then(([statusData, mailboxList]: [SetupStatus | null, Mailbox[]]) => {
        const sameOwner = back && statusData && back.owner === ownerOf(statusData);
        if (back && !sameOwner) {
          googleReturn.current = null;
          if (statusData) setActionMessage("Your workspace or account changed while you were at Google. Scan your website again here.");
        }
        // loadStatus() always defaults step3.provider to "SMTP" since the
        // backend doesn't track a single "selected provider" - detect the
        // provider a returning team actually has connected so revisiting this
        // step doesn't silently switch them back to SMTP and risk submitting
        // blank SMTP credentials over their real mailbox.
        const activeMailbox = (mailboxList || []).find((mailbox) => mailbox.status === "CONNECTED");
        const detectedProvider = activeMailbox?.provider === "RESEND"
          ? "RESEND"
          : activeMailbox?.provider === "GOOGLE_WORKSPACE"
            ? "GOOGLE"
            : statusData?.hasSmtpConfig
              ? "SMTP"
              : "SMTP";
        setFormData((prev: any) => ({ ...prev, step3: { ...prev.step3, provider: detectedProvider }, ...(sameOwner && { step15: back.step15 }) }));
      })
      .finally(() => setLoading(false));
  }, []);

  async function handleSaveStep(stepId: number) {
    if (stepId === 1 && !outreachMode) {
      setActionMessage("Choose who you're reaching out for to continue.");
      return;
    }
    if (stepId === 1 && formData.step1?.acknowledgedDataResponsibility !== true) {
      setActionMessage("Read the notice about your leads and tick the box to continue.");
      return;
    }
    setSaving(true);
    setActionMessage(null);
    try {
      if (stepId === 3) {
        const provider = formData.step3?.provider || "GOOGLE";

        if (provider === "SMTP") {
          const smtpPayload = {
            host: formData.step3?.host,
            port: Number(formData.step3?.port || 587),
            secure: Boolean(formData.step3?.secure),
            user: formData.step3?.user,
            password: formData.step3?.password,
            fromName: formData.step3?.fromName || formData.step3?.fromEmail,
            email: formData.step3?.fromEmail || formData.step3?.user,
            dkimSelector: formData.step3?.dkimSelector || undefined,
          };

          const res = await fetch(`${apiBase}/integrations/smtp/connect`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(smtpPayload),
          });

          const data = await readJson(res);
          if (!res.ok) {
            throw new Error(data.error || "Failed to connect SMTP server. Please check credentials.");
          }
        } else if (provider === "RESEND") {
          const resendInboundDomain = formData.step3?.resendInboundDomain || "";
          const resendWebhookSecret = formData.step3?.resendWebhookSecret || "";
          // Reply capture only works when both pieces are set together - one without the
          // other can't verify or route inbound replies. Fail loudly here rather than
          // silently saving a half-configuration that looks connected but never works.
          if (Boolean(resendInboundDomain) !== Boolean(resendWebhookSecret)) {
            throw new Error(
              "Reply capture needs both the inbound domain and the webhook signing secret - fill in both, or leave both blank to skip it for now."
            );
          }

          const resendPayload = {
            apiKey: formData.step3?.resendApiKey,
            fromName: formData.step3?.resendFromName,
            email: formData.step3?.resendEmail,
            inboundDomain: resendInboundDomain || undefined,
            webhookSecret: resendWebhookSecret || undefined,
          };

          const res = await fetch(`${apiBase}/integrations/resend/connect`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(resendPayload),
          });

          const data = await readJson(res);
          if (!res.ok) {
            throw new Error(data.error || "Failed to connect Resend. Please check the API key.");
          }
        }
        // GOOGLE / MICROSOFT connect via their own OAuth buttons, not this form submit — nothing to POST here.
      } else {
        const payload = stepId === 15 ? websiteScanPayload(formData.step15) : stepId === 1 ? formData.step1 : stepId === 2 ? formData.step2 : stepId === 5 ? formData.step5 : stepId === 6 ? formData.step6 : stepId === 9 ? formData.step9 : null;
        if (payload) {
          const res = await fetch(`${apiBase}/setup/save`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ step: stepId, data: payload }),
          });

          const data = await readJson(res);
          if (!res.ok) {
            throw new Error(data.error || `Failed to save setup step ${stepId}.`);
          }
        }
      }

      const fresh = await loadStatus();
      await loadMailboxes();
      const next = nextStepId(visibleIds, stepId);
      if (next) setActiveStep(next);
      else if (flow === "quick" && (!fresh || fresh.leadCount <= 0 || fresh.campaignCount <= 0)) {
        // Steps 7 and 8 save nothing themselves, so "done" must mean the leads and campaign really exist.
        setActionMessage(!fresh ? "Could not confirm your leads and campaign. Try again." : fresh.leadCount <= 0 ? "Add at least one lead first. Quick start is not done until a lead and a campaign exist." : "Create a campaign first. Quick start is not done until a lead and a campaign exist.");
      } else if (flow === "quick") {
        // Quick start gets a first campaign in place; sending still needs a mailbox and a voice, so carry on to them.
        setFlow("full");
        setActiveStep(3);
        toast.success("Quick start done. Next: connect a mailbox and set your voice so messages can be sent.");
      } else router.push("/dashboard");
    } catch (error) {
      setActionMessage(error instanceof Error ? error.message : "Unable to save setup step.");
    } finally {
      setSaving(false);
    }
  }

  async function connectGoogleMailbox() {
    setSaving(true);
    setActionMessage(null);
    try {
      const res = await fetch(`${apiBase}/integrations/google/oauth/start?next=${encodeURIComponent("/setup?step=3")}`);
      const data = await readJson(res);
      if (!data.authUrl) throw new Error("Google authorization URL was not returned.");
      window.location.assign(data.authUrl);
    } catch (error) {
      setActionMessage(error instanceof Error ? error.message : "Unable to start Google connection.");
      setSaving(false);
    }
  }

  function connectMicrosoftMailbox() {
    window.location.href = `/api/integrations/microsoft/oauth/start?state=${encodeURIComponent("/setup?step=3")}`;
  }

  async function syncMailbox(mailboxId: string) {
    setActionMessage("Syncing mailbox activity...");
    try {
      const res = await fetch(`${apiBase}/integrations/google/mailboxes/sync`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ mailboxId }),
      });
      const data = await readJson(res);
      setActionMessage(`Sync complete: ${data.replies ?? 0} replies, ${data.bounces ?? 0} bounces.`);
      await loadMailboxes();
    } catch (error) {
      setActionMessage(error instanceof Error ? error.message : "Unable to sync mailbox activity.");
    }
  }

  async function checkDomain() {
    setSaving(true);
    setActionMessage(null);
    try {
      // Each provider needs different DNS records verified against a
      // different source of truth: Resend's records come straight from
      // Resend's own Domains API (its own SPF/DKIM values, not Google's), so
      // it gets its own endpoint rather than reusing the Google checker.
      const isResend = formData.step3?.provider === "RESEND";
      // A team's own SMTP server has no Google records to look for: it gets its own check, using the
      // DKIM selector typed in the SMTP form and the SPF include of the known host (if it is one).
      const isSmtp = formData.step3?.provider === "SMTP";
      const res = await fetch(`${apiBase}/integrations/${isResend ? "resend" : isSmtp ? "smtp" : "google"}/domain-checks`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(
          isResend
            ? { domain: formData.step3?.domain }
            : isSmtp
            ? {
                domain: formData.step3?.domain,
                selector: formData.step3?.dkimSelector?.trim() || undefined,
                spfInclude: presetForHost(formData.step3?.host)?.spfInclude || undefined,
              }
            : {
                domain: formData.step3?.domain,
                selector: formData.step3?.selector || "google",
                mailboxId: mailboxes[0]?.id || null,
              }
        ),
      });
      const data = await readJson(res);
      if (!res.ok) throw new Error(data.error || "Unable to check DNS records.");
      setDomainCheck(data.result);
    } catch (error) {
      setActionMessage(error instanceof Error ? error.message : "Unable to check DNS records.");
    } finally {
      setSaving(false);
    }
  }

  if (loading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center bg-background text-foreground">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!status) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center bg-background p-6 text-foreground">
        <section className="max-w-lg rounded-lg border border-warning/30 bg-warning/20 p-6">
          <AlertTriangle className="h-6 w-6 text-warning" />
          <h1 className="mt-4 text-2xl font-semibold text-foreground">Setup is unavailable</h1>
          <p className="mt-2 text-sm text-foreground/80">{loadError || "Retry status loading or sign in again."}</p>
          <button className="mt-6 rounded-lg bg-card px-4 py-2 text-sm font-semibold text-foreground" onClick={() => { setLoading(true); loadStatus().finally(() => setLoading(false)); }}>
            Retry setup
          </button>
        </section>
      </div>
    );
  }

  // A deep link to a step this mode hides (e.g. ?step=13 for a personal user) opens step 1.
  const active = visibleSteps.find((step) => step.id === activeStep) ?? visibleSteps[0]!;
  const ActiveIcon = active.icon;
  const previous = previousStepId(visibleIds, active.id);

  return (
    <div className="bg-background text-foreground">
      <SetupIntro />
      <div className="mx-auto flex w-full max-w-7xl flex-col gap-6 px-4 py-6 md:px-6 lg:flex-row">
        <aside className="lg:sticky lg:top-[75px] lg:h-[calc(100vh-99px)] lg:w-80">
          <div className="flex h-full flex-col rounded-lg border border-foreground/10 bg-background/70">
            <div className="border-b border-foreground/10 p-5">
              <p className="text-xs font-semibold uppercase tracking-wide text-primary">Launch setup</p>
              <h1 className="mt-2 text-2xl font-semibold text-foreground">Readiness wizard</h1>
              <div className="mt-5">
                <div className="flex items-center justify-between text-sm">
                  <span className="text-muted-foreground">Overall progress</span>
                  <span className="font-semibold text-foreground">{completion}%</span>
                </div>
                <div className="mt-2 h-2 rounded-full bg-card">
                  <div className="h-full rounded-full bg-primary/80 transition-all duration-500" style={{ width: `${completion}%` }} />
                </div>
              </div>
              <HourglassBuddy stepId={active.id} completion={completion} completedCount={visibleSteps.filter((step) => stepComplete(step.id)).length} saving={saving} errorMessage={actionMessage} />
            </div>

            <nav className="min-h-0 flex-1 overflow-y-auto p-3">
              {visibleSteps.map((step, index) => {
                const Icon = step.icon;
                const complete = stepComplete(step.id);
                const selected = active.id === step.id;
                return (
                  <button
                    key={step.id}
                    type="button"
                    onClick={() => setActiveStep(step.id)}
                    className={`mb-1 grid w-full grid-cols-[2rem_1fr_auto] items-center gap-3 rounded-lg px-3 py-3 text-left transition ${selected ? "bg-card text-foreground" : "text-foreground/80 hover:bg-foreground/5 hover:text-foreground"}`}
                  >
                    <span className={`flex h-8 w-8 items-center justify-center rounded-md ${selected ? "bg-background text-foreground" : complete ? "bg-success/10 text-success" : "bg-card text-muted-foreground"}`}>
                      {complete ? <Check className="h-4 w-4" /> : <Icon className="h-4 w-4" />}
                    </span>
                    <span>
                      <span className="block text-sm font-semibold">{index + 1}. {step.title}</span>
                      <span className={`mt-0.5 block text-xs ${selected ? "text-muted-foreground" : "text-muted-foreground"}`}>{complete ? "Ready" : "Needs review"}</span>
                    </span>
                    <ChevronRight className="h-4 w-4 opacity-50" />
                  </button>
                );
              })}
            </nav>
          </div>
        </aside>

        <section className="min-w-0 flex-1">
          <header className="rounded-lg border border-foreground/10 bg-background/60 p-6">
            <div className="flex flex-col gap-5 md:flex-row md:items-start md:justify-between">
              <div className="max-w-2xl">
                <div className="flex items-center gap-3">
                  <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <ActiveIcon className="h-5 w-5" />
                  </span>
                  <p className="text-sm font-medium text-primary">Step {visibleIds.indexOf(active.id) + 1} of {visibleIds.length}</p>
                  <button
                    type="button"
                    onClick={() => {
                      const next: SetupFlow = flow === "quick" ? "full" : "quick";
                      setFlow(next);
                      // Keep the step the user sees in both directions: activeStep may still name a step the other flow hides.
                      setActiveStep(active.id);
                    }}
                    className="text-xs font-medium text-muted-foreground underline underline-offset-2 hover:text-foreground"
                  >
                    {flow === "quick" ? "Show all setup steps" : "Back to quick start"}
                  </button>
                </div>
                <h2 className="mt-5 text-3xl font-semibold tracking-tight text-foreground">{active.title}</h2>
                <p className="mt-2 max-w-2xl text-base text-muted-foreground">{active.description}</p>
              </div>
              <StatusPill ready={stepComplete(active.id)} />
            </div>
          </header>

          <form className="mt-5 space-y-5" onSubmit={(event) => { event.preventDefault(); handleSaveStep(active.id); }}>
            {active.id === 1 && (
              <LaunchBrief
                status={status}
                mode={outreachMode}
                message={actionMessage}
                acknowledged={formData.step1?.acknowledgedDataResponsibility === true}
                onAcknowledge={(value) => {
                  setActionMessage(null);
                  setFormData({ ...formData, step1: { ...formData.step1, acknowledgedDataResponsibility: value } });
                }}
                onChoose={(mode) => {
                  setActionMessage(null);
                  setFormData({ ...formData, step1: { ...formData.step1, outreachMode: mode } });
                }}
              />
            )}
            {active.id === 2 && <WorkspaceIdentity formData={formData} setFormData={setFormData} />}
            {active.id === 3 && (
              <MailboxProviderStep
                status={status}
                formData={formData}
                setFormData={setFormData}
                mailboxes={mailboxes}
                mailboxLoading={mailboxLoading}
                actionMessage={actionMessage}
                domainCheck={domainCheck}
                onClearDomainCheck={() => setDomainCheck(null)}
                onConnectGoogle={connectGoogleMailbox}
                onConnectMicrosoft={connectMicrosoftMailbox}
                onReload={loadMailboxes}
                onSync={syncMailbox}
                onCheckDomain={checkDomain}
                saving={saving}
              />
            )}
            {active.id === 4 && <OptionalChannels status={status} emailReady={stepComplete(3)} onOpenEmail={() => setActiveStep(3)} />}
            {active.id === 5 && <MessageVoice formData={formData} setFormData={setFormData} />}
            {active.id === 6 && <AiDrafting formData={formData} setFormData={setFormData} status={status} />}
            {active.id === 7 && <LeadInputs status={status} onOpenLeads={() => router.push("/leads/import")} />}
            {active.id === 8 && <CampaignPlan status={status} onOpenCampaigns={() => router.push("/campaigns")} />}
            {(active.id === 7 || active.id === 8) && actionMessage ? <p role="alert" className="rounded-lg bg-primary/10 px-3 py-2 text-sm text-primary">{actionMessage}</p> : null}
            {active.id === 9 && <MeetingAssets formData={formData} setFormData={setFormData} status={status} />}
            {active.id === 10 && <CommercialReadiness status={status} />}
            {active.id === 11 && <Handoffs status={status} />}
            {active.id === 12 && <NotificationsStep />}
            {active.id === 13 && <InviteTeamStep />}
            {active.id === 14 && <DomainsStep />}
            {active.id === 15 && (
              <WebsiteScanStep
                apiBase={apiBase}
                state={formData.step15 ?? { url: "", profile: null, createIcp: false }}
                onChange={(next) => setFormData({ ...formData, step15: next })}
                savedAt={(status.aiConfig as { companyProfile?: { confirmedAt?: string } } | null)?.companyProfile?.confirmedAt ?? null}
                owner={ownerOf(status)}
                takeGoogleCode={() => {
                  const code = googleReturn.current?.code ?? null;
                  if (googleReturn.current) googleReturn.current.code = null;
                  return code;
                }}
              />
            )}

            <footer className="flex flex-col gap-3 rounded-lg border border-foreground/10 bg-background/60 p-4 sm:flex-row sm:items-center sm:justify-between">
              <button
                type="button"
                onClick={() => previous && setActiveStep(previous)}
                disabled={!previous}
                className="inline-flex items-center justify-center gap-2 rounded-lg border border-foreground/10 px-4 py-2.5 text-sm font-semibold text-foreground/80 transition hover:bg-foreground/5 disabled:cursor-not-allowed disabled:opacity-40"
              >
                <ChevronLeft className="h-4 w-4" /> Back
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex items-center justify-center gap-2 rounded-lg bg-primary/80 px-5 py-2.5 text-sm font-semibold text-foreground transition hover:bg-primary/20 disabled:cursor-wait disabled:opacity-70"
              >
                {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                {continueLabel(active.id, formData.step3?.provider)}
              </button>
            </footer>
          </form>
        </section>
      </div>
    </div>
  );
}

const MAILBOX_PROVIDERS = [
  { id: "GOOGLE", label: "Google Workspace", hint: "Sign in with Google", comingSoon: false },
  { id: "MICROSOFT", label: "Microsoft 365", hint: "Sign in with Microsoft", comingSoon: false },
  { id: "SMTP", label: "SMTP", hint: "Any mail server, app password", comingSoon: false },
  { id: "RESEND", label: "Resend", hint: "Resend API key", comingSoon: false },
] as const;

function MailboxProviderStep(props: {
  status: SetupStatus;
  formData: any;
  setFormData: (value: any) => void;
  mailboxes: Mailbox[];
  mailboxLoading: boolean;
  actionMessage: string | null;
  domainCheck: DomainCheckResult | null;
  onClearDomainCheck: () => void;
  onConnectGoogle: () => void;
  onConnectMicrosoft: () => void;
  onReload: () => void;
  onSync: (mailboxId: string) => void;
  onCheckDomain: () => void;
  saving: boolean;
}) {
  const connected = props.mailboxes.filter((mailbox) => mailbox.status === "CONNECTED");
  const [showReplyCapture, setShowReplyCapture] = useState(false);
  const [smtpTest, setSmtpTest] = useState<{ busy: boolean; ok: boolean; message: string | null }>({ busy: false, ok: false, message: null });

  // Sends one real test email to the sender's own address, so wrong host, port or password show up now.
  async function testSmtp() {
    const s = props.formData.step3 || {};
    const sender = String(s.fromEmail || s.user || "").trim();
    setSmtpTest({ busy: true, ok: false, message: null });
    try {
      const res = await fetch("/api/integrations/smtp/test", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ host: s.host, port: s.port, secure: Boolean(s.secure), user: s.user, password: s.password, fromName: s.fromName, email: sender, recipientEmail: sender }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(data.error || "The test email could not be sent.");
      setSmtpTest({ busy: false, ok: true, message: `Test email sent to ${sender}. Check that inbox.` });
    } catch (error) {
      setSmtpTest({ busy: false, ok: false, message: error instanceof Error ? error.message : "The test email could not be sent." });
    }
  }
  const provider = props.formData.step3?.provider || "SMTP";
  const existingResendInboundDomain = connected.find((mailbox) => mailbox.provider === "RESEND")?.metadata?.inboundDomain || "";
  const setProvider = (next: string) => {
    // Records from the previously selected provider don't apply to the newly
    // selected one (different DNS requirements per provider) - clear them so
    // stale results aren't shown under the wrong provider.
    props.onClearDomainCheck();
    props.setFormData({ ...props.formData, step3: { ...props.formData.step3, provider: next } });
  };
  const setStep3 = (patch: Record<string, any>) => props.setFormData({ ...props.formData, step3: { ...props.formData.step3, ...patch } });

  return (
    <div className="grid gap-5 xl:grid-cols-[1.15fr_0.85fr]">
      <div className="space-y-5">
        <section className={panelClass}>
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <h3 className="text-xl font-semibold text-foreground">Connected mailboxes</h3>
              <p className="mt-1 text-sm text-muted-foreground">Every mailbox connected below — from any provider — becomes available as a sender for outreach campaigns.</p>
            </div>
            <button type="button" onClick={props.onReload} className="rounded-lg border border-foreground/10 p-2 text-foreground/80 hover:bg-foreground/5" title="Refresh mailboxes">
              <RefreshCw className={`h-4 w-4 ${props.mailboxLoading ? "animate-spin" : ""}`} />
            </button>
          </div>

          <div className="mt-5 space-y-3">
            {props.mailboxes.length === 0 ? (
              <div className="rounded-lg border border-dashed border-foreground/15 p-6 text-sm text-muted-foreground">
                No mailboxes are connected yet. Pick a provider below to connect the mailbox that should send approved campaign emails.
              </div>
            ) : props.mailboxes.map((mailbox) => (
              <div key={mailbox.id} className="rounded-lg border border-foreground/10 bg-background/50 p-4">
                <div className="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
                  <div>
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-semibold text-foreground">{mailbox.displayName || mailbox.email}</p>
                      <span className="rounded-full bg-foreground/10 px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-foreground/80">{mailbox.provider || "GOOGLE_WORKSPACE"}</span>
                      <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${mailbox.status === "CONNECTED" ? "bg-success/10 text-success" : "bg-warning/10 text-warning"}`}>{mailbox.status.replace(/_/g, " ")}</span>
                    </div>
                    <p className="mt-1 text-sm text-muted-foreground">{mailbox.email}</p>
                  </div>
                  <button type="button" onClick={() => props.onSync(mailbox.id)} className="rounded-lg border border-foreground/10 px-3 py-2 text-sm font-semibold text-foreground hover:bg-foreground/5">
                    Sync replies
                  </button>
                </div>
                <dl className="mt-4 grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
                  <Metric label="Sent today" value={`${mailbox.sentToday}/${mailbox.dailyLimit}`} />
                  <Metric label="Delay" value={`${mailbox.minDelaySeconds}s`} />
                  <Metric label="Replies" value={String(mailbox.replyCount)} />
                  <Metric label="Bounces" value={String(mailbox.bounceCount)} />
                </dl>
              </div>
            ))}
          </div>

          {props.actionMessage ? <p className="mt-4 rounded-lg bg-primary/10 px-3 py-2 text-sm text-primary">{props.actionMessage}</p> : null}
        </section>

        <section className={panelClass}>
          <h3 className="text-xl font-semibold text-foreground">Choose a sending provider</h3>
          <p className="mt-1 text-sm text-muted-foreground">Google Workspace and Microsoft 365 connect via OAuth (recommended — no app password). SMTP and Resend save when you click Continue below.</p>

          <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2" role="radiogroup" aria-label="Sending provider">
            {MAILBOX_PROVIDERS.map((p) => (
              <button
                key={p.id}
                type="button"
                role="radio"
                aria-checked={provider === p.id}
                disabled={p.comingSoon}
                onClick={() => setProvider(p.id)}
                title={p.comingSoon ? "Coming soon" : undefined}
                className={`flex min-w-0 flex-col items-start rounded-lg border px-4 py-3 text-left transition ${
                  p.comingSoon
                    ? "cursor-not-allowed border-foreground/5 text-muted-foreground"
                    : provider === p.id
                      ? "border-primary/60 bg-primary/10 text-primary"
                      : "border-foreground/10 text-foreground/80 hover:bg-foreground/5"
                }`}
              >
                <span className="text-sm font-semibold">
                  {p.label}
                  {p.comingSoon ? <span className="ml-1.5 rounded-full bg-foreground/5 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-muted-foreground">Soon</span> : null}
                </span>
                <span className="mt-0.5 text-xs font-normal text-muted-foreground">{p.hint}</span>
              </button>
            ))}
          </div>

          <div className="mt-5">
            {provider === "SMTP" && (
              <div className="rounded-lg border border-foreground/10 bg-background/40 p-4">
                <p className="text-sm text-muted-foreground">Any SMTP-capable mail server. Reply detection relies on IMAP polling rather than a native inbox webhook.</p>
                <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
                  <Field label="Mail provider">
                    <select
                      className={inputClass}
                      value={presetForHost(props.formData.step3?.host)?.id || ""}
                      onChange={(event) => {
                        const preset = SMTP_PRESETS.find((p) => p.id === event.target.value);
                        if (preset) setStep3({ host: preset.host, port: preset.port, secure: preset.secure });
                      }}
                    >
                      <option value="">Other (enter the host below)</option>
                      {SMTP_PRESETS.map((p) => <option key={p.id} value={p.id}>{p.label}</option>)}
                    </select>
                    {presetForHost(props.formData.step3?.host)?.note && (
                      <p className="mt-1 text-xs text-muted-foreground">{presetForHost(props.formData.step3?.host)?.note}</p>
                    )}
                  </Field>
                  <Field label="SMTP host">
                    <input className={inputClass} value={props.formData.step3?.host || ""} onChange={(event) => setStep3({ host: event.target.value })} />
                  </Field>
                  <Field label="Port">
                    <input className={inputClass} value={props.formData.step3?.port || ""} onChange={(event) => setStep3({ port: event.target.value })} />
                  </Field>
                  <Field label="Username">
                    <input type="email" className={inputClass} value={props.formData.step3?.user || ""} onChange={(event) => setStep3({
                      user: event.target.value,
                      fromEmail: props.formData.step3?.fromEmail || event.target.value,
                      // The domain readiness panel needs the sending domain: take it from the address typed here.
                      // It follows the typing until the user edits the domain themselves.
                      ...(!props.formData.step3?.domain || props.formData.step3.domain === domainOfEmail(props.formData.step3?.user)
                        ? { domain: domainOfEmail(event.target.value) }
                        : {}),
                    })} />
                  </Field>
                  <Field label="App password">
                    <input type="password" className={inputClass} value={props.formData.step3?.password || ""} onChange={(event) => setStep3({ password: event.target.value })} />
                  </Field>
                  <Field label="DKIM selector (optional)">
                    <input className={inputClass} placeholder="e.g. s1 or mail" value={props.formData.step3?.dkimSelector || ""} onChange={(event) => setStep3({ dkimSelector: event.target.value })} />
                    <p className="mt-1 text-xs text-muted-foreground">Your mail provider shows this where it gives you the DKIM record. Leave it empty and we will try common ones.</p>
                  </Field>
                </div>
                <button
                  type="button"
                  onClick={() => void testSmtp()}
                  disabled={smtpTest.busy || !props.formData.step3?.host || !props.formData.step3?.user || !props.formData.step3?.password}
                  className="mt-4 rounded-lg border border-primary/30 bg-primary/10 px-4 py-2 text-sm font-semibold text-primary hover:bg-primary/15 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {smtpTest.busy ? "Sending test email…" : "Send a test email to myself"}
                </button>
                {smtpTest.message ? (
                  <p role="status" className={`mt-2 text-sm ${smtpTest.ok ? "text-success" : "text-warning"}`}>{smtpTest.message}</p>
                ) : null}
              </div>
            )}

            {provider === "RESEND" && (
              <div className="rounded-lg border border-foreground/10 bg-background/40 p-4">
                <p className="text-sm text-muted-foreground">Send via the Resend API. Reply detection is optional and configured later in Settings → Mailboxes.</p>
                <div className="mt-4 grid gap-4 sm:grid-cols-2 xl:grid-cols-1 2xl:grid-cols-2">
                  <Field label="Resend API key">
                    <input type="password" placeholder="re_xxxxxxxxxxxx" className={inputClass} value={props.formData.step3?.resendApiKey || ""} onChange={(event) => setStep3({ resendApiKey: event.target.value })} />
                  </Field>
                  <Field label="From display name">
                    <input className={inputClass} value={props.formData.step3?.resendFromName || ""} onChange={(event) => setStep3({ resendFromName: event.target.value })} />
                  </Field>
                  <Field label="From sender email (verified domain)">
                    <input
                      type="email"
                      className={inputClass}
                      value={props.formData.step3?.resendEmail || ""}
                      onChange={(event) => {
                        const email = event.target.value;
                        const patch: Record<string, any> = { resendEmail: email };
                        // The domain readiness panel below needs this same domain -
                        // prefill it from the sender address instead of making the
                        // user type the domain a second time.
                        const emailDomain = email.split("@")[1];
                        if (emailDomain && !props.formData.step3?.domain) {
                          patch["domain"] = emailDomain;
                        }
                        setStep3(patch);
                      }}
                    />
                  </Field>
                </div>

                <div className="mt-4 border-t border-foreground/10 pt-3">
                  <button
                    type="button"
                    onClick={() => setShowReplyCapture((v) => !v)}
                    className="flex w-full items-center justify-between text-left text-xs font-semibold text-primary hover:text-primary"
                  >
                    <span>Reply capture (optional, advanced)</span>
                    <span>{showReplyCapture ? "▲" : "▼"}</span>
                  </button>
                  {showReplyCapture && (
                    <div className="mt-3 space-y-3 rounded-lg border border-foreground/10 bg-background/40 p-3">
                      <p className="text-[11px] leading-relaxed text-muted-foreground">
                        Resend doesn't have an inbox, so detecting a prospect's reply requires your own dedicated
                        receiving domain. In your own Resend dashboard: (1) verify a subdomain you control for
                        receiving (e.g. reply.yourdomain.com) and add the MX record Resend gives you - never reuse a
                        domain you also send real mail from; (2) create a webhook for the email.received event
                        pointed at {process.env["NEXT_PUBLIC_RUNTIME_API_URL"] || "https://api.craftmyfunnel.live"}/webhooks/resend;
                        (3) paste that webhook's signing secret below. You can skip this now and set it up later in
                        Settings → Mailboxes - until both fields are filled in, replies won't be detected.
                      </p>
                      <Field label="Your verified inbound domain">
                        <input
                          type="text"
                          placeholder="reply.yourdomain.com"
                          className={inputClass}
                          value={props.formData.step3?.resendInboundDomain || ""}
                          onChange={(event) => setStep3({ resendInboundDomain: event.target.value })}
                        />
                        {/* Domain (unlike the secret below) isn't sensitive, so show what's already
                            saved - the field itself stays blank-by-default (matching the API key
                            field's convention) so leaving it blank on a resave never wipes it. */}
                        {existingResendInboundDomain && !props.formData.step3?.resendInboundDomain && (
                          <p className="mt-1 text-[11px] text-muted-foreground">
                            Currently configured: {existingResendInboundDomain}. Leave blank to keep it.
                          </p>
                        )}
                      </Field>
                      <Field label="Your webhook signing secret">
                        <input
                          type="password"
                          placeholder={existingResendInboundDomain ? "•••••••••••• (leave blank to keep the saved one)" : "whsec_xxxxxxxxxxxx"}
                          className={inputClass}
                          value={props.formData.step3?.resendWebhookSecret || ""}
                          onChange={(event) => setStep3({ resendWebhookSecret: event.target.value })}
                        />
                      </Field>
                    </div>
                  )}
                </div>
              </div>
            )}

            {provider === "GOOGLE" && (
              <div className="rounded-lg border border-foreground/10 bg-background/40 p-4">
                <p className="text-sm text-muted-foreground">Connect a Google Workspace / Gmail mailbox via OAuth. No app password needed, and replies are detected natively.</p>
                <button
                  type="button"
                  onClick={props.onConnectGoogle}
                  disabled={props.saving}
                  className="mt-4 rounded-lg border border-primary/60 bg-primary/10 px-4 py-2.5 text-sm font-semibold text-primary transition hover:bg-primary/20 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {props.saving ? "Redirecting…" : "Connect Google Workspace"}
                </button>
              </div>
            )}

            {provider === "MICROSOFT" && (
              <div className="rounded-lg border border-foreground/10 bg-background/40 p-4">
                <p className="text-sm text-muted-foreground">Connect a Microsoft 365 / Outlook mailbox via OAuth. No app password needed.</p>
                <button
                  type="button"
                  onClick={props.onConnectMicrosoft}
                  disabled={props.saving}
                  className="mt-4 rounded-lg border border-primary/60 bg-primary/10 px-4 py-2.5 text-sm font-semibold text-primary transition hover:bg-primary/20 disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {props.saving ? "Redirecting…" : "Connect Microsoft 365"}
                </button>
              </div>
            )}
          </div>
        </section>
      </div>

      <section className={panelClass}>
        <div className="flex items-start gap-3">
          <ShieldCheck className="mt-1 h-5 w-5 text-primary" />
          <div>
            <h3 className="text-xl font-semibold text-foreground">Domain readiness</h3>
            <p className="mt-1 text-sm text-muted-foreground">
              {provider === "RESEND"
                ? "Check the DNS records Resend needs for this domain, and add any missing ones wherever this domain's DNS is hosted (Cloudflare, GoDaddy, etc.)."
                : provider === "SMTP"
                ? "Check that your domain has the MX, SPF, DKIM and DMARC records that keep mail out of spam. For each missing one we show what to add wherever this domain's DNS is hosted (Cloudflare, GoDaddy, etc.)."
                : "Check MX, SPF, DMARC, and DKIM records for your sending domain before scaled sending."}
            </p>
          </div>
        </div>

        <div className="mt-5 grid gap-4">
          <Field label="Sending domain">
            <input className={inputClass} value={props.formData.step3?.domain || ""} placeholder="example.com" onChange={(event) => setStep3({ domain: event.target.value })} />
          </Field>
          {provider !== "RESEND" && (
            <Field label="DKIM selector">
              {provider === "SMTP" ? (
                <input className={inputClass} placeholder="from your provider" value={props.formData.step3?.dkimSelector || ""} onChange={(event) => setStep3({ dkimSelector: event.target.value })} />
              ) : (
                <input className={inputClass} value={props.formData.step3?.selector || "google"} onChange={(event) => setStep3({ selector: event.target.value })} />
              )}
            </Field>
          )}
        </div>

        <button type="button" onClick={props.onCheckDomain} disabled={props.saving || !props.formData.step3?.domain} className="mt-4 w-full rounded-lg border border-primary/30 bg-primary/10 px-4 py-2.5 text-sm font-semibold text-primary hover:bg-primary/15 disabled:cursor-not-allowed disabled:opacity-50">
          Check DNS records
        </button>

        {props.domainCheck ? (
          <div className="mt-5 space-y-3">
            <StatusLine label="Overall" ready={props.domainCheck.status === "VERIFIED"} />
            {Object.entries(props.domainCheck.records).map(([key, record]) => (
              <div key={key}>
                <StatusLine label={`${key.toUpperCase()} ${record.host}`} ready={record.status === "VERIFIED"} />
                {record.status !== "VERIFIED" && record.hint ? (
                  <div className="mt-1.5 rounded-lg border border-foreground/10 bg-background/60 p-3 text-xs text-foreground/80">
                    <p>{record.hint}</p>
                    {record.expected ? <p className="mt-1 break-all font-mono text-primary">{record.expected}</p> : null}
                  </div>
                ) : null}
                {record.status !== "VERIFIED" && !record.hint && record.values.length > 0 ? (
                  <div className="mt-1.5 rounded-lg border border-foreground/10 bg-background/60 p-3 font-mono text-xs text-foreground/80">
                    <p className="text-muted-foreground">Add this DNS record{record.values.length > 1 ? "s" : ""}:</p>
                    {record.values.map((value, i) => (
                      <p key={i} className="mt-1 break-all">
                        <span className="text-primary">{record.type || "TXT"}</span>{" "}
                        <span className="text-muted-foreground">{record.host}</span> → {value}
                      </p>
                    ))}
                  </div>
                ) : null}
              </div>
            ))}
            {props.domainCheck.missing.length > 0 ? (
              <p className="rounded-lg bg-warning/10 px-3 py-2 text-sm text-warning">Missing: {props.domainCheck.missing.join(", ")}</p>
            ) : null}
          </div>
        ) : (
          <div className="mt-5 space-y-2 text-sm text-muted-foreground">
            <ChecklistItem label="At least one connected mailbox" passed={connected.length > 0 || props.status.canSendEmail} />
            <ChecklistItem label="Domain records checked" passed={false} />
            <ChecklistItem label="A sending provider is configured" passed={props.status.canSendEmail} />
          </div>
        )}
      </section>
    </div>
  );
}

const OUTREACH_MODES: Array<{ mode: OutreachMode; title: string; text: string; icon: typeof User }> = [
  { mode: "personal", title: "My own lead generation", text: "You're finding and contacting leads for yourself. Skips brand, handoff and team steps.", icon: User },
  { mode: "company", title: "On behalf of a company", text: "You're reaching out to other companies for your company or a client, with teammates and brand details.", icon: Building2 },
];

function LaunchBrief({
  status,
  mode,
  message,
  acknowledged,
  onAcknowledge,
  onChoose,
}: {
  status: SetupStatus;
  mode: OutreachMode | null;
  message: string | null;
  acknowledged: boolean;
  onAcknowledge: (value: boolean) => void;
  onChoose: (mode: OutreachMode) => void;
}) {
  return (
    <div className="space-y-5">
      <section className={panelClass}>
        <h3 className="text-xl font-semibold text-foreground">Who are you reaching out for?</h3>
        <div className="mt-5 grid gap-3 md:grid-cols-2" role="radiogroup" aria-label="Who are you reaching out for?">
          {OUTREACH_MODES.map((option) => {
            const selected = mode === option.mode;
            const Icon = option.icon;
            return (
              <button
                key={option.mode}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => onChoose(option.mode)}
                className={`rounded-lg border p-4 text-left transition ${selected ? "border-primary/30 bg-primary/10" : "border-foreground/10 bg-background/40 hover:border-foreground/30"}`}
              >
                <Icon className={`h-5 w-5 ${selected ? "text-primary" : "text-muted-foreground"}`} />
                <span className="mt-3 block text-sm font-semibold text-foreground">{option.title}</span>
                <span className="mt-1 block text-sm text-muted-foreground">{option.text}</span>
              </button>
            );
          })}
        </div>
        {message ? <p className="mt-4 rounded-lg bg-primary/10 px-3 py-2 text-sm text-primary">{message}</p> : null}
      </section>
      <section className={panelClass}>
        <h3 className="text-xl font-semibold text-foreground">Your leads and your responsibilities</h3>
        <div className="mt-4 space-y-3 text-sm text-foreground/80">
          <p>You own the leads you collect and the data you store about them.</p>
          <p>
            You are responsible for getting consent, publishing a privacy policy, honouring unsubscribe and data-deletion requests, and following the
            laws that apply to you and your recipients.
          </p>
          <p>This product gives you tools: a consent checkbox on landing page forms, a data-deletion page and a do-not-contact list. It does not give legal advice.</p>
        </div>
        <label className="mt-5 flex items-start gap-3 text-sm text-foreground">
          <input type="checkbox" className="mt-1" checked={acknowledged} onChange={(e) => onAcknowledge(e.target.checked)} />
          <span>I understand and accept these responsibilities for my team.</span>
        </label>
      </section>
      <section className={panelClass}>
        <h3 className="text-xl font-semibold text-foreground">Account and launch goal</h3>
        <div className="mt-5 grid gap-3 md:grid-cols-2">
          <ChecklistItem label="Account exists" passed={status.hasAccount} />
          <ChecklistItem label="Email is verified" passed={status.isEmailVerified} />
          <ChecklistItem label="Notice about your leads accepted" passed={hasDataResponsibilityAck(status.aiConfig)} />
          <ChecklistItem label="Qualified lead definition reviewed" passed={false} />
          <ChecklistItem label="Meeting workflow tracking confirmed" passed={false} />
        </div>
      </section>
    </div>
  );
}

function WorkspaceIdentity({ formData, setFormData }: any) {
  return (
    <section className={panelClass}>
      <h3 className="text-xl font-semibold text-foreground">Brand details</h3>
      <div className="mt-5 grid gap-4 md:grid-cols-2">
        <Field label="Company name"><input className={inputClass} value={formData.step2?.companyName || ""} onChange={(e) => setFormData({ ...formData, step2: { ...formData.step2, companyName: e.target.value } })} /></Field>
        <Field label="Portal title"><input className={inputClass} value={formData.step2?.portalTitle || ""} onChange={(e) => setFormData({ ...formData, step2: { ...formData.step2, portalTitle: e.target.value } })} /></Field>
        <Field label="Logo URL"><input className={inputClass} value={formData.step2?.logoUrl || ""} onChange={(e) => setFormData({ ...formData, step2: { ...formData.step2, logoUrl: e.target.value } })} /></Field>
        <Field label="Guidelines URL"><input className={inputClass} value={formData.step2?.guidelinesUrl || ""} onChange={(e) => setFormData({ ...formData, step2: { ...formData.step2, guidelinesUrl: e.target.value } })} /></Field>
      </div>
    </section>
  );
}

const SOCIAL_ACCOUNTS_URL = getBrowserApiUrl("/social/accounts");

function OptionalChannels({ status, emailReady, onOpenEmail }: { status: SetupStatus; emailReady: boolean; onOpenEmail: () => void }) {
  const liveKeys = useLiveFeatureKeys();
  // Meta connects on /settings/social, which the creator-funnel switch hides. WhatsApp sends from
  // sequences don't depend on the "whatsapp" switch (that only hides the /whatsapp page).
  const metaLive = liveKeys.has("creator-funnel");
  const { data: social } = useSWR<{ accounts: Array<{ platform: string; status: string }> }>(
    metaLive ? SOCIAL_ACCOUNTS_URL : null,
    (url: string) => fetch(url, { cache: "no-store" }).then((res) => (res.ok ? res.json() : { accounts: [] })),
  );
  const metaConnected = (social?.accounts ?? []).some((a) => (a.platform === "FACEBOOK_PAGE" || a.platform === "INSTAGRAM") && a.status === "CONNECTED");
  const setUpBelow = <span className="text-xs text-muted-foreground">Set up below</span>;

  const connectors = [
    {
      label: "Email",
      icon: Mail,
      text: "Send sequences from Google Workspace, Microsoft 365, SMTP or Resend.",
      live: true,
      connected: emailReady,
      action: <button type="button" onClick={onOpenEmail} className="text-xs font-semibold text-primary hover:text-primary">Set up email</button>,
    },
    {
      label: "LinkedIn",
      icon: Linkedin,
      text: "The Chrome extension saves profiles as leads and gives you LinkedIn steps to do yourself.",
      live: true,
      connected: status.hasLinkedInSession,
      action: setUpBelow,
    },
    {
      label: "Meta (Facebook and Instagram)",
      icon: Facebook,
      text: "Post from your Facebook Page and Instagram, and answer DMs and comments.",
      live: metaLive,
      connected: metaConnected,
      action: <a href="/settings/social" className="text-xs font-semibold text-primary hover:text-primary">Connect</a>,
    },
    {
      label: "WhatsApp",
      icon: MessageSquare,
      text: "Send WhatsApp messages from sequences through the WhatsApp Business API.",
      live: true,
      connected: status.hasWhatsApp,
      action: setUpBelow,
    },
  ];

  return (
    <div className="space-y-5">
      <section className={panelClass}>
        <h3 className="text-xl font-semibold text-foreground">Your outreach channels</h3>
        <div className="mt-5 grid gap-3 md:grid-cols-2">
          {connectors.map((connector) => {
            const Icon = connector.icon;
            return (
              <div key={connector.label} className={`rounded-lg border border-foreground/10 bg-background/40 p-4 ${connector.live || connector.connected ? "" : "opacity-60"}`}>
                <div className="flex items-center justify-between gap-3">
                  <span className="flex items-center gap-2 text-sm font-semibold text-foreground"><Icon className="h-4 w-4 text-muted-foreground" />{connector.label}</span>
                  {connector.connected ? (
                    <span className="flex items-center gap-1 text-xs text-success"><CheckCircle2 className="h-3.5 w-3.5" />Connected</span>
                  ) : !connector.live ? (
                    <span className="rounded-full border border-foreground/10 px-2 py-0.5 text-xs text-muted-foreground">Coming soon</span>
                  ) : (
                    connector.action
                  )}
                </div>
                <p className="mt-2 text-sm text-muted-foreground">{connector.text}</p>
              </div>
            );
          })}
        </div>
      </section>
      <ExtensionSyncToken />
      <ExtensionAutoEnrich />
      <WabaSetupSection />
    </div>
  );
}

function WabaSetupSection() {
  const apiBase = getBrowserApiBase().replace(/\/$/, "");
  const [settings, setSettings] = useState<WabaSettings | null>(null);

  useEffect(() => {
    let cancelled = false;
    fetch(`${apiBase}/whatsapp/settings`)
      .then((res) => (res.ok ? res.json() : { hasWaba: false, phoneNumberId: null }))
      .then((data) => { if (!cancelled) setSettings(data); })
      .catch(() => { if (!cancelled) setSettings({ hasWaba: false, phoneNumberId: null }); });
    return () => { cancelled = true; };
  }, [apiBase]);

  return (
    <section className={panelClass}>
      <h3 className="text-lg font-semibold text-foreground">WhatsApp Business API (optional)</h3>
      <p className="mt-2 text-sm text-muted-foreground">
        Only needed if you plan to send WhatsApp messages from drip sequences. Skip this if you don&apos;t have a WhatsApp Business account yet - sequences will queue a task for a rep to send manually instead.
      </p>
      <div className="mt-4">
        {settings ? <WabaSetupCard settings={settings} onSaved={setSettings} /> : <p className="text-sm text-muted-foreground">Loading...</p>}
      </div>
    </section>
  );
}

function ExtensionSyncToken() {
  const [syncToken, setSyncToken] = useState<{ token: string; expiresAt: string; team: { id: string; name: string } | null } | null>(null);
  const [generating, setGenerating] = useState(false);

  async function generate() {
    setGenerating(true);
    try {
      const res = await fetch("/api/extension/token", { method: "POST" });
      const data = await res.json();
      if (!res.ok || !data.ok) {
        toast.error(data.error || "Failed to generate sync token");
        return;
      }
      setSyncToken({ token: data.token, expiresAt: data.expiresAt, team: data.team ?? null });
    } catch (error: any) {
      toast.error(error?.message || "Failed to generate sync token");
    } finally {
      setGenerating(false);
    }
  }

  async function copy() {
    if (!syncToken) return;
    try {
      await navigator.clipboard.writeText(syncToken.token);
      toast.success("Copied to clipboard");
    } catch (error: any) {
      toast.error(error?.message || "Failed to copy to clipboard");
    }
  }

  return (
    <section className={panelClass}>
      <h3 className="text-lg font-semibold text-foreground">Connect the Chrome extension</h3>
      <p className="mt-2 text-sm text-muted-foreground">
        Open the extension popup and click &quot;Connect to CraftMyFunnel&quot;. A tab opens here and links the extension to your account, with nothing to copy or paste. The extension saves every lead to the team you&apos;re in when you connect.
      </p>
      <a
        href={STORE_URL}
        target="_blank"
        rel="noopener noreferrer"
        className="mt-3 inline-flex items-center gap-1 text-sm font-semibold text-primary hover:text-primary"
      >
        Install the extension from the Chrome Web Store <ExternalLink className="h-3.5 w-3.5" />
      </a>
      <div className="mt-4 border-t border-foreground/10 pt-4">
        <p className="text-sm text-muted-foreground">
          No Connect button in your extension (version 1.1.0 or older), or using a self-hosted workspace? Generate a sync token and paste it into the popup&apos;s &quot;Sync token&quot; field (in 1.2.0, under &quot;Advanced: connect manually&quot;). Version 1.1.0 also asks for an extension key: any text works there.
        </p>
        <button
          type="button"
          onClick={generate}
          disabled={generating}
          className="mt-3 rounded-lg bg-primary/90 px-4 py-2 text-sm font-semibold text-foreground transition hover:bg-primary/80 disabled:opacity-60"
        >
          {generating ? "Generating..." : "Generate sync token"}
        </button>
        {syncToken && (
          <div className="mt-4 space-y-2">
            <div className="flex gap-2">
              <code className="flex-1 overflow-x-auto rounded-lg border border-foreground/10 bg-background/70 p-3 text-xs text-foreground">
                {syncToken.token}
              </code>
              <button type="button" onClick={copy} aria-label="Copy sync token" className="rounded-lg border border-foreground/10 bg-foreground/5 p-3 text-foreground hover:bg-foreground/10">
                <Copy className="h-4 w-4" />
              </button>
            </div>
            <p className="text-xs text-muted-foreground">Paste into the extension popup's "Sync token" field. Expires {new Date(syncToken.expiresAt).toLocaleDateString()}.</p>
            {syncToken.team && (
              <p className="text-xs text-foreground/80">
                This token saves leads to the team <span className="font-semibold text-foreground">{syncToken.team.name}</span>. The extension&apos;s &quot;Check Connection&quot; should show the same team.
              </p>
            )}
          </div>
        )}
      </div>
    </section>
  );
}

// Team switch: leads the extension saves are enriched automatically (1 credit each).
function ExtensionAutoEnrich() {
  const apiBase = getBrowserApiBase().replace(/\/$/, "");
  const [enabled, setEnabled] = useState<boolean | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    fetch(`${apiBase}/settings/extension`, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => { if (!cancelled && data) setEnabled(Boolean(data.autoEnrichCapturedLeads)); })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [apiBase]);

  async function toggle() {
    if (enabled === null) return;
    setSaving(true);
    try {
      const res = await fetch(`${apiBase}/settings/extension`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ autoEnrichCapturedLeads: !enabled }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        toast.error(data.error || "Couldn't save the setting");
        return;
      }
      setEnabled(Boolean(data.autoEnrichCapturedLeads));
    } catch (error: any) {
      toast.error(error?.message || "Couldn't save the setting");
    } finally {
      setSaving(false);
    }
  }

  return (
    <section className={panelClass}>
      <div className="flex items-start justify-between gap-4">
        <div>
          <h3 className="text-lg font-semibold text-foreground">Enrich captured leads</h3>
          <p className="mt-2 text-sm text-muted-foreground">
            When the extension saves a LinkedIn profile, look up the person&apos;s work email and company domain, add their Crystal personality profile if Crystal is connected, and score the lead. Uses 1 credit per new lead.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={enabled === true}
          aria-label="Enrich captured leads"
          onClick={toggle}
          disabled={enabled === null || saving}
          className={`relative mt-1 inline-flex h-6 w-11 shrink-0 items-center rounded-full transition disabled:opacity-60 ${enabled ? "bg-primary" : "bg-secondary"}`}
        >
          <span className={`inline-block h-5 w-5 rounded-full bg-card transition ${enabled ? "translate-x-5" : "translate-x-0.5"}`} />
        </button>
      </div>
    </section>
  );
}

function MessageVoice({ formData, setFormData }: any) {
  return (
    <section className={panelClass}>
      <h3 className="text-xl font-semibold text-foreground">Drafting voice</h3>
      <div className="mt-5 grid gap-4 md:grid-cols-2">
        <Field label="Tone"><input className={inputClass} value={formData.step5?.tone || ""} onChange={(e) => setFormData({ ...formData, step5: { ...formData.step5, tone: e.target.value } })} /></Field>
        <Field label="Greeting"><input className={inputClass} value={formData.step5?.greetingStyle || ""} onChange={(e) => setFormData({ ...formData, step5: { ...formData.step5, greetingStyle: e.target.value } })} /></Field>
        <Field label="Signoff"><input className={inputClass} value={formData.step5?.signOff || ""} onChange={(e) => setFormData({ ...formData, step5: { ...formData.step5, signOff: e.target.value } })} /></Field>
        <Field label="Structure"><input className={inputClass} value={formData.step5?.formulation || ""} onChange={(e) => setFormData({ ...formData, step5: { ...formData.step5, formulation: e.target.value } })} /></Field>
      </div>
      <Field label="How you sound"><textarea className={`${inputClass} mt-5 min-h-28`} value={formData.step5?.voice || ""} onChange={(e) => setFormData({ ...formData, step5: { ...formData.step5, voice: e.target.value } })} /></Field>
      <Field label="Rules to follow"><textarea className={`${inputClass} mt-5 min-h-20`} value={formData.step5?.constraints || ""} onChange={(e) => setFormData({ ...formData, step5: { ...formData.step5, constraints: e.target.value } })} /></Field>
    </section>
  );
}

function AiDrafting({ formData, setFormData, status }: any) {
  return (
    <section className={panelClass}>
      <h3 className="text-xl font-semibold text-foreground">AI provider</h3>
      <p className="mt-1 text-sm text-muted-foreground">Used for draft preparation. Keep approval controls separate from generation.</p>
      <Field label="Provider API key"><input type="password" className={`${inputClass} mt-5`} value={formData.step6?.geminiKey || ""} onChange={(e) => setFormData({ ...formData, step6: { ...formData.step6, geminiKey: e.target.value } })} /></Field>
      <div className="mt-4"><ChecklistItem label="Drafting key saved" passed={status.hasGeminiKey} /></div>
    </section>
  );
}

function LeadInputs({ status, onOpenLeads }: { status: SetupStatus; onOpenLeads: () => void }) {
  return (
    <section className={panelClass}>
      <h3 className="text-xl font-semibold text-foreground">Lead segment</h3>
      <div className="mt-5 grid gap-3 md:grid-cols-3">
        <Metric label="Imported leads" value={String(status.leadCount)} />
        <Metric label="Reachable by email" value={String(status.leadsWithEmail)} />
        <Metric label="Campaigns" value={String(status.campaignCount)} />
      </div>
      {status.leadCount > 0 ? (
        <div className="mt-5 rounded-lg bg-success/10 border border-success/30 p-4 text-success text-sm flex items-center justify-between">
          <span>Lead segment ready ({status.leadCount} leads imported). You do not need to re-upload.</span>
          <button type="button" onClick={onOpenLeads} className="text-xs text-primary hover:underline">Manage leads</button>
        </div>
      ) : (
        <button type="button" onClick={onOpenLeads} className="mt-5 rounded-lg border border-foreground/10 px-4 py-2 text-sm font-semibold hover:bg-foreground/5">Open lead import</button>
      )}
    </section>
  );
}

function CampaignPlan({ status, onOpenCampaigns }: { status: SetupStatus; onOpenCampaigns: () => void }) {
  return (
    <section className={panelClass}>
      <h3 className="text-xl font-semibold text-foreground">Campaign plan</h3>
      <p className="mt-1 text-sm text-muted-foreground">Review workflow configuration before outreach begins.</p>
      <div className="mt-5"><ChecklistItem label={status.campaignCount > 0 ? "Campaign ready" : "Needs setup"} passed={status.campaignCount > 0} /></div>
      {status.campaignCount > 0 ? (
        <div className="mt-5 rounded-lg bg-success/10 border border-success/30 p-4 text-success text-sm flex items-center justify-between">
          <span>Campaign workflow is active ({status.campaignCount} campaign configured). No duplicate setup required.</span>
          <button type="button" onClick={onOpenCampaigns} className="text-xs text-primary hover:underline">View campaigns</button>
        </div>
      ) : (
        <button type="button" onClick={onOpenCampaigns} className="mt-5 inline-flex items-center gap-2 rounded-lg border border-foreground/10 px-4 py-2 text-sm font-semibold hover:bg-foreground/5">Create campaign <ExternalLink className="h-4 w-4" /></button>
      )}
      <MeetingGoalField />
    </section>
  );
}

// Optional: the team's monthly meeting goal, which Home tracks pace against. Skipping is fine.
function MeetingGoalField() {
  const url = getBrowserApiUrl("/dashboard/meeting-goal");
  const [goal, setGoal] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetch(url, { cache: "no-store" })
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => { if (data?.goal) setGoal(String(data.goal)); })
      .catch(() => {});
  }, [url]);

  const save = async () => {
    const value = Number(goal);
    if (!Number.isInteger(value) || value < 1 || value > 1000) {
      toast.error("Enter a whole number from 1 to 1000.");
      return;
    }
    setSaving(true);
    try {
      const res = await fetch(url, { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ goal: value }) });
      if (!res.ok) throw new Error();
      toast.success("Goal saved. Home will show your pace.");
    } catch {
      toast.error("Couldn't save the goal. You can set it later on Home.");
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="mt-6 border-t border-foreground/10 pt-5">
      <Field label="How many meetings a month do you want? (optional)">
        <div className="flex gap-2">
          <input className={`${inputClass} max-w-[10rem]`} type="number" inputMode="numeric" min={1} max={1000} placeholder="e.g. 20" value={goal} onChange={(e) => setGoal(e.target.value)} />
          <button type="button" onClick={save} disabled={saving || !goal} className="rounded-lg border border-foreground/10 px-4 py-2 text-sm font-semibold hover:bg-foreground/5 disabled:opacity-50">{saving ? "Saving..." : "Save goal"}</button>
        </div>
      </Field>
      <p className="mt-2 text-xs text-muted-foreground">Home shows whether you're on pace. Skip this if you're not sure yet.</p>
    </div>
  );
}

function MeetingAssets({ formData, setFormData, status }: any) {
  return (
    <section className={panelClass}>
      <h3 className="text-xl font-semibold text-foreground">Meeting support links</h3>
      <div className="mt-5 grid gap-4 md:grid-cols-2">
        <Field label="Calendar link"><input className={inputClass} value={formData.step9?.calendarLink || ""} onChange={(e) => setFormData({ ...formData, step9: { ...formData.step9, calendarLink: e.target.value } })} /></Field>
        <Field label="Proof or demo URL"><input className={inputClass} value={formData.step9?.demoUrl || ""} onChange={(e) => setFormData({ ...formData, step9: { ...formData.step9, demoUrl: e.target.value } })} /></Field>
      </div>
      <div className="mt-4"><ChecklistItem label={`${status.uploadedDocCount} proof assets uploaded`} passed={status.uploadedDocCount > 0} /></div>
    </section>
  );
}

function CommercialReadiness({ status }: { status: SetupStatus }) {
  return (
    <div className="space-y-4">
      <SimpleChecklist items={[["Credits available", status.teamCredits > 0], [`Credit balance: ${status.teamCredits}`, status.teamCredits > 0], ["Chargeable execution gated by balance", true]]} />
      {status.teamCredits <= 0 && (
        <a
          href="/credits"
          className="inline-flex items-center gap-2 rounded-lg border border-primary/60 bg-primary/10 px-4 py-2.5 text-sm font-semibold text-primary transition hover:bg-primary/20"
        >
          Add credits to start sending
        </a>
      )}
    </div>
  );
}

function Handoffs({ status }: { status: SetupStatus }) {
  return (
    <div className="space-y-5">
      <SimpleChecklist items={[["Advanced channels deferred safely", PRODUCT_FLAGS.emailFirstBeta], [`Edge node: ${status.edgeNodeStatus}`, status.edgeNodeOptional || status.edgeNodeStatus === "UP"], [status.edgeNodeMessage || "Core cloud workflow available", true]]} />
      <EdgeNodePairingSection apiBase={getBrowserApiBase()} purchased={status.edgeNodePurchased} paired={status.edgeNodePaired} pairingStatus={status.edgeNodePairingStatus} endsAt={status.edgeNodeEndsAt} />
      <AiMaskingSection apiBase={getBrowserApiBase()} purchased={status.aiMaskingPurchased} initiallyOn={status.maskAiPersonalData} endsAt={status.aiMaskingEndsAt} />
    </div>
  );
}

function NotificationsStep() {
  return (
    <section className={panelClass}>
      <h3 className="text-xl font-semibold text-foreground">Notification preferences</h3>
      <p className="mt-1 text-sm text-muted-foreground">Control which system emails and in-app alerts your team receives. Changes save immediately and can be revisited anytime in Settings.</p>
      <div className="mt-5">
        <NotificationSettings />
      </div>
    </section>
  );
}

// One list per role. Roles are the workspace invite roles the invites API accepts
// (lib/invitations.ts WORKSPACE_ASSIGNABLE_ROLES); accepting an invite applies that role.
const INVITE_GROUPS = [
  { role: "ORG_ADMIN", title: "Admins", text: "Run the workspace with you: settings, mailboxes and integrations, and inviting people.", placeholder: "ops@acme.com" },
  { role: "SALES_USER", title: "Team", text: "Work leads, campaigns and the inbox day to day.", placeholder: "jane@acme.com\nraj@acme.com" },
  { role: "CALLER", title: "Human callers", text: "People who make calls for you. They only see the call queue.", placeholder: "calls@acme.com" },
] as const;

type InviteRole = (typeof INVITE_GROUPS)[number]["role"];
type InviteResult = { email: string; ok: boolean; error?: string; emailed?: boolean; inviteLink?: string; role: InviteRole };

function parseEmails(text: string) {
  return Array.from(new Set(text.split(/[\n,]+/).map((value) => value.trim().toLowerCase()).filter((value) => value.length > 0)));
}

function InviteTeamStep() {
  const apiBase = getBrowserApiBase().replace(/\/$/, "");
  const [texts, setTexts] = useState<Record<InviteRole, string>>({ ORG_ADMIN: "", SALES_USER: "", CALLER: "" });
  const [sending, setSending] = useState(false);
  const [results, setResults] = useState<InviteResult[] | null>(null);

  const parsed = INVITE_GROUPS.map((group) => ({ role: group.role, emails: parseEmails(texts[group.role]) }));
  const total = parsed.reduce((sum, group) => sum + group.emails.length, 0);
  // The same address in two lists would get two invites with different roles: block it.
  const seen = new Map<string, number>();
  parsed.forEach((group) => group.emails.forEach((email) => seen.set(email, (seen.get(email) ?? 0) + 1)));
  const duplicates = [...seen].filter(([, n]) => n > 1).map(([email]) => email);

  async function sendInvites() {
    if (total === 0 || duplicates.length > 0) return;
    setSending(true);
    setResults(null);
    const all: InviteResult[] = [];
    const sentByRole: Partial<Record<InviteRole, boolean>> = {};
    try {
      // One request per role, in order, so a failure on one list never hides the others.
      for (const group of parsed) {
        if (group.emails.length === 0) continue;
        const res = await fetch(`${apiBase}/invitations/team`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ emails: group.emails, role: group.role }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          group.emails.forEach((email) => all.push({ email, ok: false, error: data.error || "Failed to send invite", role: group.role }));
          continue;
        }
        (data.results || []).forEach((r: Omit<InviteResult, "role">) => all.push({ ...r, role: group.role }));
        sentByRole[group.role] = (data.results || []).every((r: { ok: boolean }) => r.ok);
      }
    } catch (error: any) {
      toast.error(error?.message || "Failed to send invites");
    } finally {
      setResults(all);
      const succeeded = all.filter((r) => r.ok).length;
      if (succeeded > 0) toast.success(`Created ${succeeded} invite${succeeded === 1 ? "" : "s"}`);
      // Clear only the lists that fully went through, so failed addresses stay to retry.
      setTexts((current) => {
        const next = { ...current };
        (Object.keys(sentByRole) as InviteRole[]).forEach((role) => { if (sentByRole[role]) next[role] = ""; });
        return next;
      });
      setSending(false);
    }
  }

  const titleFor = (role: InviteRole) => INVITE_GROUPS.find((group) => group.role === role)!.title;

  return (
    <section className={panelClass}>
      <h3 className="text-xl font-semibold text-foreground">Invite your team</h3>
      <p className="mt-1 text-sm text-muted-foreground">
        Put each person in the list for the role they need. One email per line, or separate them with commas.
        This step is optional and can be skipped.
      </p>
      <div className="mt-5 grid gap-4 lg:grid-cols-3">
        {INVITE_GROUPS.map((group, i) => (
          <div key={group.role} className="flex min-w-0 flex-col rounded-lg border border-foreground/10 bg-background/40 p-4">
            <label htmlFor={`invite-${group.role}`} className="text-sm font-semibold text-foreground">{group.title}</label>
            <p className="mt-1 text-xs text-muted-foreground">{group.text}</p>
            <textarea
              id={`invite-${group.role}`}
              className={`${inputClass} mt-3 min-h-28 flex-1`}
              placeholder={group.placeholder}
              value={texts[group.role]}
              onChange={(event) => setTexts((current) => ({ ...current, [group.role]: event.target.value }))}
            />
            <p className="mt-2 text-xs text-muted-foreground">{parsed[i]!.emails.length} email{parsed[i]!.emails.length === 1 ? "" : "s"}</p>
          </div>
        ))}
      </div>
      {duplicates.length > 0 && (
        <p role="alert" className="mt-3 text-sm text-warning">
          {duplicates.join(", ")} {duplicates.length === 1 ? "is" : "are"} in more than one list. Keep each person in one list.
        </p>
      )}
      <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
        <p className="text-xs text-muted-foreground">{total} email{total === 1 ? "" : "s"} ready to invite</p>
        <button
          type="button"
          onClick={sendInvites}
          disabled={sending || total === 0 || duplicates.length > 0}
          className="rounded-lg bg-primary px-4 py-2 text-sm font-semibold text-primary-foreground transition hover:bg-primary/90 disabled:opacity-60"
        >
          {sending ? "Sending..." : `Send invite${total === 1 ? "" : "s"}`}
        </button>
      </div>
      {results && results.length > 0 && (
        <div className="mt-4 space-y-2">
          {results.map((result) => (
            <div key={`${result.role}-${result.email}`} className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-foreground/10 bg-background/40 px-3 py-2 text-sm">
              <span className="min-w-0 truncate text-foreground">{result.email}</span>
              <span className="shrink-0 text-xs text-muted-foreground">{titleFor(result.role)}</span>
              {result.ok ? (
                <span className="shrink-0 text-success">{result.emailed ? "Invited" : "Not emailed: send the link"}</span>
              ) : (
                <span className="shrink-0 text-chart-4">{result.error || "Failed"}</span>
              )}
              {result.ok && !result.emailed && (
                <code className="block w-full select-all break-all rounded bg-muted p-2 text-xs">{result.inviteLink}</code>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}

function ActionPanel({ title, text, ready, action, onAction }: { title: string; text: string; ready: boolean; action: string; onAction: () => void }) {
  return (
    <section className={panelClass}>
      <h3 className="text-xl font-semibold text-foreground">{title}</h3>
      <p className="mt-1 text-sm text-muted-foreground">{text}</p>
      <div className="mt-5"><ChecklistItem label={ready ? "Ready for review" : "Needs setup"} passed={ready} /></div>
      <button type="button" onClick={onAction} className="mt-5 inline-flex items-center gap-2 rounded-lg border border-foreground/10 px-4 py-2 text-sm font-semibold hover:bg-foreground/5">{action} <ExternalLink className="h-4 w-4" /></button>
    </section>
  );
}

function SimpleChecklist({ items }: { items: Array<[string, boolean]> }) {
  return <section className={panelClass}><div className="space-y-3">{items.map(([label, passed]) => <ChecklistItem key={label} label={label} passed={passed} />)}</div></section>;
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label><span className={labelClass}>{label}</span>{children}</label>;
}

function ChecklistItem({ label, passed }: { label: string; passed: boolean }) {
  return (
    <div className="flex items-center gap-3 rounded-lg border border-foreground/10 bg-background/40 px-3 py-2.5">
      {passed ? <CheckCircle2 className="h-5 w-5 text-success" /> : <Circle className="h-5 w-5 text-muted-foreground" />}
      <span className="text-sm text-foreground">{label}</span>
    </div>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return <div className="rounded-lg border border-foreground/10 bg-background/50 p-3"><dt className="text-xs uppercase tracking-wide text-muted-foreground">{label}</dt><dd className="mt-1 text-lg font-semibold text-foreground">{value}</dd></div>;
}

function StatusLine({ label, ready }: { label: string; ready: boolean }) {
  return <div className="flex items-center justify-between gap-3 rounded-lg border border-foreground/10 px-3 py-2 text-sm"><span className="truncate text-foreground/80">{label}</span><StatusPill ready={ready} /></div>;
}

function StatusPill({ ready }: { ready: boolean }) {
  return <span className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-semibold ${ready ? "bg-success/10 text-success" : "bg-warning/10 text-warning"}`}>{ready ? "Ready" : "Needs review"}</span>;
}

function continueLabel(stepId: number, provider?: string) {
  if (stepId === 3) return provider === "RESEND" ? "Save Resend and continue" : provider === "SMTP" ? "Save SMTP and continue" : "Continue";
  if (stepId === 7) return "Continue to campaign plan";
  if (stepId === 14) return "Open dashboard";
  return "Save and continue";
}

async function readJson(res: Response) {
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data?.error || `Request failed (${res.status}).`);
  return data;
}
