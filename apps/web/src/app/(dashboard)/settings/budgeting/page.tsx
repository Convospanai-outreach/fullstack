"use client";

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { SectionHeader } from '@/components/ui/SectionHeader';
import { GlassCard } from '@/components/ui/GlassCard';
import { Wallet, CreditCard } from 'lucide-react';
import { getBrowserApiBase } from "@/lib/api/browserBase";

type Balance = number | "loading" | "forbidden" | "failed";

export default function UsagePage() {
    const [balance, setBalance] = useState<Balance>("loading");

    const [retrying, setRetrying] = useState(false);

    const load = useCallback(async () => {
        try {
            const res = await fetch(getBrowserApiBase() + "/billing/usage");
            if (res.status === 403) return setBalance("forbidden");
            const data = res.ok ? await res.json() : null;
            setBalance(typeof data?.balance === "number" ? data.balance : "failed");
        } catch {
            setBalance("failed");
        }
    }, []);

    useEffect(() => { load(); }, [load]);

    // The button stays mounted during a retry so keyboard focus isn't lost.
    const retry = async () => {
        if (retrying) return;
        setRetrying(true);
        await load();
        setRetrying(false);
    };

    return (
        <div className="space-y-8 max-w-6xl">
            <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                <SectionHeader
                    title="Usage"
                    subtitle="Your workspace's credit balance."
                />
                {typeof balance === "number" && (
                    <Link
                        href="/credits"
                        className="inline-flex items-center gap-2 px-4 py-2.5 bg-primary hover:bg-primary/90 text-primary-foreground font-semibold text-sm rounded-xl transition-all"
                    >
                        <CreditCard className="w-4 h-4" />
                        Buy Credits / Top Up
                    </Link>
                )}
            </div>

            <GlassCard className="p-6 space-y-2">
                <div className="flex justify-between items-center text-muted-foreground">
                    <span className="text-xs font-bold uppercase tracking-wider">Available credits</span>
                    <Wallet className="w-5 h-5 text-primary" />
                </div>
                <div className="text-3xl font-black text-foreground">{typeof balance === "number" ? balance.toLocaleString() : "—"}</div>
                {balance === "forbidden" && (
                    <p className="text-sm text-muted-foreground">Only a workspace admin or owner can see the balance and buy credits.</p>
                )}
                {balance === "failed" && (
                    <p role="alert" className="text-sm text-muted-foreground">
                        Couldn't load your balance.{" "}
                        <button type="button" onClick={retry} aria-disabled={retrying} className="font-semibold text-primary underline">
                            {retrying ? "Trying again…" : "Try again"}
                        </button>
                    </p>
                )}
            </GlassCard>
        </div>
    );
}
