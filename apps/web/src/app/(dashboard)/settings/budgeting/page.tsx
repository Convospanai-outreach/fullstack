"use client";

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { GlassCard } from '@/components/ui/GlassCard';
import { Wallet, CreditCard } from 'lucide-react';
import { getBrowserApiBase } from "@/lib/api/browserBase";

export default function UsagePage() {
    // null = not known (loading, no permission, or the request failed). Never show that as zero.
    const [balance, setBalance] = useState<number | null>(null);

    useEffect(() => {
        fetch(getBrowserApiBase() + "/billing/usage")
            .then((res) => (res.ok ? res.json() : Promise.reject(res.status)))
            .then((data) => setBalance(typeof data.balance === "number" ? data.balance : null))
            .catch(() => setBalance(null));
    }, []);

    return (
        <div className="space-y-8 max-w-6xl">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                <SectionHeader
                    title="Usage"
                    subtitle="Your workspace's credit balance."
                />
                <Link
                    href="/credits"
                    className="inline-flex items-center gap-2 px-4 py-2.5 bg-primary hover:bg-primary/90 text-primary-foreground font-semibold text-sm rounded-xl transition-all"
                >
                    <CreditCard className="w-4 h-4" />
                    Buy Credits / Top Up
                </Link>
            </div>

            <GlassCard className="p-6 space-y-2">
                <div className="flex justify-between items-center text-muted-foreground">
                    <span className="text-xs font-bold uppercase tracking-wider">Available credits</span>
                    <Wallet className="w-5 h-5 text-primary" />
                </div>
                <div className="text-3xl font-black text-foreground">{balance === null ? "—" : balance.toLocaleString()}</div>
            </GlassCard>
        </div>
    );
}
