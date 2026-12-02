"use client";

import { useCallback, useEffect, useRef, useState } from "react";

type DnsState = "points_here" | "unconfirmed" | "elsewhere" | "missing" | "unknown";

interface DnsCheck {
    state: DnsState;
    found: string[];
}

const POLL_MS = 20_000;

// The plain-words answer to "did my DNS change work?", for a domain that is still pending.
export function dnsMessage(check: DnsCheck | null, domain: string, target: string): { tone: "ok" | "wait" | "fix"; text: string } {
    if (!check) return { tone: "wait", text: "Checking your DNS…" };
    switch (check.state) {
        case "points_here":
            return { tone: "ok", text: "Your DNS is correct. We are now issuing the secure certificate; this usually takes a few minutes and the status above updates by itself." };
        case "unconfirmed":
            return { tone: "wait", text: `${domain} has no CNAME we can see, only addresses on Cloudflare, so DNS alone can't confirm it points at ${target}. Make sure the record above is added at your DNS provider; the status above turns Active once Cloudflare verifies it.` };
        case "elsewhere":
            return { tone: "fix", text: `${domain} points to ${check.found.join(", ")}, not to ${target}. Change that record to ${target}. If it is an A record, delete it first; a name can have only one kind of record.` };
        case "missing":
            return { tone: "wait", text: `We can't see a record for ${domain} yet. Add the CNAME above at your DNS provider. Changes can take from a few minutes to a few hours to spread; this page keeps checking.` };
        default:
            return { tone: "wait", text: "We couldn't reach DNS just now. This page will try again in a moment." };
    }
}

export function DomainDnsStatus({ id, domain, target, onActive }: { id: string; domain: string; target: string; onActive?: () => void }) {
    const [check, setCheck] = useState<DnsCheck | null>(null);
    const [checking, setChecking] = useState(false);
    // Held in a ref so a parent that re-renders (and re-creates onActive) does not restart the polling.
    const onActiveRef = useRef(onActive);
    useEffect(() => {
        onActiveRef.current = onActive;
    }, [onActive]);

    const run = useCallback(async () => {
        setChecking(true);
        try {
            const res = await fetch(`/api/settings/branding/domains/check?id=${encodeURIComponent(id)}`);
            const data = await res.json();
            if (data?.ok) {
                setCheck({ state: data.state, found: data.found || [] });
                // Let the list re-read the stored status, which the background poll moves to active.
                if (data.state === "points_here") onActiveRef.current?.();
            }
        } catch {
            setCheck({ state: "unknown", found: [] });
        } finally {
            setChecking(false);
        }
    }, [id]);

    useEffect(() => {
        run();
        const timer = setInterval(run, POLL_MS);
        return () => clearInterval(timer);
    }, [run]);

    const message = dnsMessage(check, domain, target);
    const color = message.tone === "ok" ? "text-success" : message.tone === "fix" ? "text-destructive" : "text-muted-foreground";

    return (
        <div className="space-y-1" role="status" aria-live="polite">
            <p className={`text-xs ${color}`}>{message.text}</p>
            <button
                type="button"
                onClick={run}
                disabled={checking}
                className="text-xs font-semibold text-primary underline disabled:opacity-50"
            >
                {checking ? "Checking…" : "Check my DNS now"}
            </button>
        </div>
    );
}
