"use client";

import { useState } from "react";
import {
    ShieldCheck,
    Key,
    Lock,
    EyeOff,
    FileCheck,
    Database,
    CheckCircle2,
    RefreshCw
} from "lucide-react";

export default function SovereignControlsPage() {
    const [isRotating, setIsRotating] = useState(false);

    return (
        <div className="space-y-6">
            {/* Header */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div>
                    <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-success/10 border border-success/20 text-success text-xs font-semibold uppercase tracking-wider mb-2">
                        <ShieldCheck className="w-3.5 h-3.5" />
                        Data Sovereignty & Security
                    </div>
                    <h1 className="text-3xl font-extrabold tracking-tight text-foreground">
                        Data residency
                    </h1>
                    <p className="text-sm text-muted-foreground">
                        How workspaces are kept apart, what the application encrypts, and how to keep personal data from AI models.
                    </p>
                </div>
            </div>

            {/* Core Security Cards */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
                {/* Encryption */}
                <div className="p-6 rounded-2xl bg-muted border border-border space-y-4">
                    <div className="flex items-center gap-2.5">
                        <Key className="w-5 h-5 text-success" />
                        <h2 className="text-base font-bold text-foreground">What Is Encrypted</h2>
                    </div>
                    <p className="text-xs text-muted-foreground leading-relaxed">
                        The application encrypts the credentials you connect, such as mailbox and WhatsApp access, before storing them.
                    </p>
                </div>

                {/* Tenant Isolation */}
                <div className="p-6 rounded-2xl bg-muted border border-border space-y-4">
                    <div className="flex items-center gap-2.5">
                        <Lock className="w-5 h-5 text-primary" />
                        <h2 className="text-base font-bold text-foreground">Workspace Isolation</h2>
                    </div>
                    <p className="text-xs text-muted-foreground leading-relaxed">
                        Requests are scoped to a workspace on the server. A workspace chosen by the browser is checked against your membership before data is read or changed.
                    </p>
                </div>

                {/* AI masking */}
                <div className="p-6 rounded-2xl bg-muted border border-border space-y-4">
                    <div className="flex items-center gap-2.5">
                        <EyeOff className="w-5 h-5 text-primary" />
                        <h2 className="text-base font-bold text-foreground">Personal Data and AI</h2>
                    </div>
                    <p className="text-xs text-muted-foreground leading-relaxed">
                        Hide personal data from AI models is a paid add-on under Settings, Governance. While it is on, emails, Indian mobile numbers, PAN, Aadhaar and known names become placeholders before your text goes to an AI model.
                    </p>
                </div>
            </div>

            {/* Email handling */}
            <div className="p-6 rounded-2xl bg-muted border border-border space-y-4">
                <h2 className="text-lg font-bold text-foreground flex items-center gap-2">
                    <FileCheck className="w-5 h-5 text-success" />
                    Email Handling
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs text-foreground pt-2">
                    <div className="p-4 rounded-xl bg-muted border border-border/60 space-y-1">
                        <p className="font-semibold text-foreground">One-Click Unsubscribe (RFC 8058)</p>
                        <p className="text-muted-foreground">Outreach emails carry one-click unsubscribe headers.</p>
                    </div>
                    <div className="p-4 rounded-xl bg-muted border border-border/60 space-y-1">
                        <p className="font-semibold text-foreground">Gmail Access</p>
                        <p className="text-muted-foreground">A connected Gmail account is used to send your messages and to read replies.</p>
                    </div>
                </div>
            </div>
        </div>
    );
}
