"use client";

import { useEffect, useState } from "react";
import useSWR, { mutate } from "swr";
import { toast } from "sonner";
import { SectionHeader } from "@/components/ui/SectionHeader";
import { GlassCard } from "@/components/ui/GlassCard";
import { useMenuStatus } from "@/components/dashboard/SectionTabs";
import { getBrowserApiUrl } from "@/lib/api/browserBase";

const fetcher = (url: string) => fetch(url).then((res) => res.json());

export default function NotificationsPage() {
    const { data: settings } = useSWR(getBrowserApiUrl("/settings"), fetcher);
    // Note: /api/settings returns 'notifications' object nested
    const [toggles, setToggles] = useState({
        emailGlobal: true,
        emailCampaign: true,
        emailLeads: true,
        digestEnabled: true,
        weeklyPulseEnabled: true,
        inAppGlobal: true
    });

    useEffect(() => {
        if (settings?.notifications) {
            setToggles({
                emailGlobal: settings.notifications.emailGlobal,
                emailCampaign: settings.notifications.emailCampaign,
                emailLeads: settings.notifications.emailLeads,
                digestEnabled: settings.notifications.digestEnabled ?? true,
                weeklyPulseEnabled: settings.notifications.weeklyPulseEnabled ?? true,
                inAppGlobal: settings.notifications.inAppGlobal
            });
        }
    }, [settings]);

    // The email is sent only while the Growth Pulse is on. An API older than this page does not return the setting, and would
    // answer OK without saving it.
    const showWeeklyPulse = useMenuStatus()?.growthPulse === true && typeof settings?.notifications?.weeklyPulseEnabled === "boolean";

    const handleToggle = async (key: string, value: boolean) => {
        const newToggles = { ...toggles, [key]: value };
        setToggles(newToggles);

        try {
            await fetch(getBrowserApiUrl("/settings/notifications"), {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ [key]: value })
            });
            mutate(getBrowserApiUrl("/settings"));
        } catch (error) {
            console.error("Failed to update notification");
        }
    };

    return (
        <div className="space-y-6">
            <SectionHeader title="Notifications" subtitle="Control how and when we contact you." />

            <GlassCard className="p-8 space-y-8">
                {/* Email Section */}
                <div>
                    <h3 className="text-lg font-semibold text-foreground mb-4 flex items-center">
                        <span className="mr-2">📧</span> Email Alerts
                    </h3>
                    <div className="space-y-4">
                        <Toggle
                            label="Global Email Switch"
                            desc="Turn off all email notifications"
                            checked={toggles.emailGlobal}
                            onChange={(v) => handleToggle("emailGlobal", v)}
                        />
                        <Toggle
                            label="Campaign Updates"
                            desc="When a campaign finishes or needs attention"
                            checked={toggles.emailCampaign}
                            onChange={(v) => handleToggle("emailCampaign", v)}
                        />
                        <Toggle
                            label="New Leads"
                            desc="When a new lead is enriched or replies"
                            checked={toggles.emailLeads}
                            onChange={(v) => handleToggle("emailLeads", v)}
                        />
                        <Toggle
                            label="Daily Digest"
                            desc="Each morning: what needs you, your meeting goal pace, and yesterday's results"
                            checked={toggles.digestEnabled}
                            onChange={(v) => handleToggle("digestEnabled", v)}
                        />
                        {showWeeklyPulse && (
                            <Toggle
                                label="Weekly growth summary"
                                desc="Each Monday: what changed last week, where leads are lost, and what to do next"
                                checked={toggles.weeklyPulseEnabled}
                                onChange={(v) => handleToggle("weeklyPulseEnabled", v)}
                            />
                        )}
                    </div>
                </div>

                <div className="border-t border-border pt-8">
                    <h3 className="text-lg font-semibold text-foreground mb-4 flex items-center">
                        <span className="mr-2">🔔</span> In-App
                    </h3>
                    <Toggle
                        label="Global In-App Notifications"
                        desc="Show toast notifications and badges"
                        checked={toggles.inAppGlobal}
                        onChange={(v) => handleToggle("inAppGlobal", v)}
                    />
                </div>

                <SlackAlerts />
            </GlassCard>
        </div>
    );
}

// Optional Slack push for new replies. The webhook URL is stored encrypted and never shown again.
function SlackAlerts() {
    const url = getBrowserApiUrl("/settings/notifications/slack");
    const { data, mutate: refresh } = useSWR<{ connected: boolean }>(url, fetcher);
    const [webhook, setWebhook] = useState("");
    const [saving, setSaving] = useState(false);

    const save = async (value: string | null) => {
        setSaving(true);
        try {
            const res = await fetch(url, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ url: value }),
            });
            if (!res.ok) {
                const body = await res.json().catch(() => null);
                toast.error(body?.error || "Use a Slack incoming-webhook URL that starts with https://hooks.slack.com/services/");
                return;
            }
            await refresh(await res.json(), { revalidate: false });
            setWebhook("");
            toast.success(value ? "Slack connected. We posted a test message to the channel." : "Slack alerts turned off.");
        } catch {
            toast.error("Couldn't save. Try again.");
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="border-t border-border pt-8">
            <h3 className="text-lg font-semibold text-foreground mb-1">Slack</h3>
            <p className="text-sm text-muted-foreground mb-4">
                Get a Slack message when a lead replies, with a link to the thread.{" "}
                <a href="https://api.slack.com/messaging/webhooks" target="_blank" rel="noopener noreferrer" className="text-primary hover:underline">
                    How to get a webhook URL
                </a>
            </p>
            {data?.connected ? (
                <div className="flex items-center justify-between">
                    <span className="text-sm text-foreground">Connected</span>
                    <button type="button" disabled={saving} data-write onClick={() => save(null)} className="text-sm text-muted-foreground hover:text-foreground disabled:opacity-50">
                        Turn off
                    </button>
                </div>
            ) : (
                <form data-write
                    className="flex flex-col gap-2 sm:flex-row"
                    onSubmit={(event) => {
                        event.preventDefault();
                        void save(webhook.trim());
                    }}
                >
                    <label htmlFor="slack-webhook" className="sr-only">Slack webhook URL</label>
                    <input
                        id="slack-webhook"
                        type="url"
                        autoComplete="off"
                        placeholder="https://hooks.slack.com/services/..."
                        value={webhook}
                        onChange={(event) => setWebhook(event.target.value)}
                        className="h-9 flex-1 rounded-md border border-input bg-background px-3 text-sm text-foreground"
                    />
                    <button type="submit" disabled={saving || !webhook.trim()} className="h-9 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground disabled:opacity-50">
                        {saving ? "Connecting..." : "Connect"}
                    </button>
                </form>
            )}
        </div>
    );
}

function Toggle({ label, desc, checked, onChange }: { label: string, desc: string, checked: boolean, onChange: (v: boolean) => void }) {
    return (
        <div className="flex items-center justify-between gap-4">
            <div>
                <div className="text-foreground font-medium">{label}</div>
                <div className="text-sm text-muted-foreground">{desc}</div>
            </div>
            <button
                type="button"
                role="switch"
                aria-checked={checked}
                aria-label={label}
                onClick={() => onChange(!checked)}
                className={`w-12 h-6 shrink-0 rounded-full transition-colors relative ${checked ? "bg-primary" : "bg-secondary"}`}
            >
                <div className={`absolute top-1 left-1 w-4 h-4 rounded-full bg-card transition-transform ${checked ? "translate-x-6" : "translate-x-0"}`} />
            </button>
        </div>
    );
}
