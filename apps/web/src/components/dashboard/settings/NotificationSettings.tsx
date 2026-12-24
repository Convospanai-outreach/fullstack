"use client";
import useSWR, { mutate } from "swr";
import { toast } from "sonner";
import { getBrowserApiBase } from "@/lib/api/browserBase";

const fetcher = (url: string) => fetch(url).then((res) => res.json());

export default function NotificationSettings() {
    const { data: prefs, error } = useSWR(getBrowserApiBase() + "/settings/notifications", fetcher);

    const handleToggle = async (key: string, value: boolean) => {
        // Optimistic update would be nice, but simple setState is okay for now
        // We actually need to send the whole object or PATCH. Our API expects PUT with full body or checks fields.
        // Let's assume we send updated state.

        if (!prefs) return;
        const newPrefs = { ...prefs, [key]: value };

        // Mutate local cache immediately
        mutate(getBrowserApiBase() + "/settings/notifications", newPrefs, false);

        try {
            await fetch(getBrowserApiBase() + "/settings/notifications", {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify(newPrefs),
            });
            toast.success("Settings saved");
        } catch (e) {
            toast.error("Failed to save settings");
            mutate(getBrowserApiBase() + "/settings/notifications"); // Revert
        } finally {
            // No saving state needed
        }
    };

    if (error) return <div className="text-destructive">Failed to load settings</div>;
    if (!prefs) return <div className="text-muted-foreground">Loading...</div>;

    return (
        <div className="space-y-6 text-muted-foreground">
            <h5 className="text-foreground font-medium border-b border-border pb-2">Email Notifications</h5>

            <div className="flex items-center justify-between">
                <div>
                    <div className="text-foreground">Global Email</div>
                    <div className="text-xs text-muted-foreground">Enable/Disable all email notifications</div>
                </div>
                <Toggle label="Global email" checked={prefs.emailGlobal} onChange={(v) => handleToggle("emailGlobal", v)} />
            </div>

            <div className={`space-y-4 pl-4 border-l border-border ml-2 transition-opacity ${!prefs.emailGlobal ? 'opacity-50 pointer-events-none' : ''}`}>
                <div className="flex items-center justify-between">
                    <div>
                        <div className="text-foreground">Campaign Updates</div>
                        <div className="text-xs text-muted-foreground">When a campaign starts or finishes</div>
                    </div>
                    <Toggle label="Campaign update emails" checked={prefs.emailCampaign} onChange={(v) => handleToggle("emailCampaign", v)} />
                </div>

                <div className="flex items-center justify-between">
                    <div>
                        <div className="text-foreground">New Leads</div>
                        <div className="text-xs text-muted-foreground">When a lead replies or is enriched</div>
                    </div>
                    <Toggle label="New lead emails" checked={prefs.emailLeads} onChange={(v) => handleToggle("emailLeads", v)} />
                </div>
            </div>

            <h5 className="text-foreground font-medium border-b border-border pb-2 mt-8">In-App Notifications</h5>
            <div className="flex items-center justify-between">
                <div>
                    <div className="text-foreground">Global In-App</div>
                    <div className="text-xs text-muted-foreground">Show notifications in the dashboard bell</div>
                </div>
                <Toggle label="Global in-app notifications" checked={prefs.inAppGlobal} onChange={(v) => handleToggle("inAppGlobal", v)} />
            </div>
        </div>
    );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
    return (
        <button
            type="button"
            role="switch"
            aria-checked={checked}
            aria-label={label}
            onClick={() => onChange(!checked)}
            className={`w-11 h-6 rounded-full transition-colors flex items-center px-1 ${checked ? "bg-primary" : "bg-muted"
                }`}
        >
            <div
                className={`w-4 h-4 rounded-full bg-card transition-transform ${checked ? "translate-x-5" : "translate-x-0"
                    }`}
            />
        </button>
    );
}
