"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import GovernanceLayout from "@/components/governance/GovernanceLayout";
import { StatCard } from "@/components/dashboard/StatCard";
import { ShieldCheck, FileText } from "lucide-react";
import { getBrowserApiBase } from "@/lib/api/browserBase";

export default function GovernancePage() {
    // null = not known (loading, no permission, or the request failed). Never show that as zero.
    const [violations, setViolations] = useState<number | null>(null);

    useEffect(() => {
        fetch(getBrowserApiBase() + "/settings/governance/analytics")
            .then((res) => (res.ok ? res.json() : Promise.reject(res.status)))
            .then((data) => setViolations(data.hourlyActivity.reduce((sum: number, n: number) => sum + n, 0)))
            .catch(() => setViolations(null));
    }, []);

    return (
        <GovernanceLayout>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                <StatCard
                    label="Policy Violations (24h)"
                    value={violations === null ? "—" : violations.toLocaleString()}
                    icon={ShieldCheck}
                    description="Guardrail rejections of inbox replies, social replies and keyword auto-reply text"
                />
            </div>

            <div className="mt-8">
                <div className="bg-muted border border-border p-6 rounded-2xl flex items-center justify-between">
                    <div className="flex items-center gap-4">
                        <div className="bg-muted p-3 rounded-xl text-foreground">
                            <FileText className="w-6 h-6" />
                        </div>
                        <div>
                            <h4 className="text-lg font-bold text-foreground leading-tight">Audit Log</h4>
                            <p className="text-muted-foreground text-sm">Review recorded actions in this workspace.</p>
                        </div>
                    </div>
                    <Link
                        href="/settings/audit"
                        className="bg-muted text-foreground px-6 py-2.5 rounded-xl font-bold hover:bg-accent transition border border-border"
                    >
                        View Audit Log
                    </Link>
                </div>
            </div>
        </GovernanceLayout>
    );
}
