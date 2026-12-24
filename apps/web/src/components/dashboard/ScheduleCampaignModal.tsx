"use client";

import { useDialogA11y } from "@/hooks/useDialogA11y";
import { handleNoSendingChannel } from "@/lib/campaigns/noSendingChannelToast";
import React, { useState } from 'react';
import { toast } from 'sonner';
import { ActionButton } from '../auth/ActionButton';
import { Calendar } from 'lucide-react';
import { getBrowserApiBase } from "@/lib/api/browserBase";

interface Props {
    isOpen: boolean;
    onClose: () => void;
    campaignId: string;
    campaignName: string;
    onSchedule: () => void;
}

export default function ScheduleCampaignModal({ isOpen, onClose, campaignId, campaignName, onSchedule }: Props) {
    const [date, setDate] = useState("");
    const [loading, setLoading] = useState(false);
    const dialogRef = useDialogA11y<HTMLDivElement>(isOpen, onClose);

    if (!isOpen) return null;

    const handleSchedule = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!date) return;

        setLoading(true);
        try {
            const res = await fetch(getBrowserApiBase() + "/orchestrator/run", {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                    campaignId,
                    startDate: new Date(date).toISOString()
                }),
            });

            const data = await res.json().catch(() => ({}));
            if (handleNoSendingChannel(data)) {
                onClose();
                return;
            }
            if (!res.ok) throw new Error("Failed to schedule campaign");
            if (data.status === "pending_approval") {
                toast.info(data.message || "Approval requested - start this campaign again once it is approved");
                onClose();
                return;
            }

            toast.success(`Campaign scheduled for ${new Date(date).toLocaleString()}`);
            onSchedule();
            onClose();
        } catch (error) {
            toast.error("Scheduling failed");
            console.error(error);
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-foreground/60 backdrop-blur-sm animate-in fade-in">
            <div ref={dialogRef} role="dialog" aria-modal="true" aria-labelledby="schedule-campaign-title" className="glass w-full max-w-md p-6 rounded-2xl relative border border-border shadow-2xl">
                <button
                    onClick={onClose}
                    aria-label="Close"
                    className="absolute top-4 right-4 text-muted-foreground hover:text-foreground"
                >
                    ✕
                </button>

                <div className="mb-6">
                    <h2 id="schedule-campaign-title" className="text-xl font-bold text-foreground mb-1">Schedule Campaign</h2>
                    <p className="text-sm text-muted-foreground">Run <span className="text-primary font-medium">{campaignName}</span> automatically at a future time.</p>
                </div>

                <form onSubmit={handleSchedule} className="space-y-6">
                    <div>
                        <label className="block text-xs font-semibold text-muted-foreground uppercase tracking-wider mb-2">
                            Select Start Time
                        </label>
                        <div className="relative group">
                            <input
                                aria-label="Start time"
                                type="datetime-local"
                                value={date}
                                onChange={(e) => setDate(e.target.value)}
                                className="w-full bg-muted border border-border rounded-lg px-4 py-3 text-foreground placeholder-muted-foreground focus:outline-none focus:ring-2 focus:ring-primary/50 focus:border-primary/50 transition-all [color-scheme:light]"
                                required
                                min={new Date().toISOString().slice(0, 16)}
                            />
                            <Calendar className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-muted-foreground pointer-events-none" />
                        </div>
                        <p className="mt-2 text-xs text-muted-foreground">
                            Timezone: {Intl.DateTimeFormat().resolvedOptions().timeZone}
                        </p>
                    </div>

                    <ActionButton fullWidth disabled={loading}>
                        {loading ? "Scheduling..." : "Confirm Schedule"}
                    </ActionButton>
                </form>
            </div>
        </div>
    );
}
