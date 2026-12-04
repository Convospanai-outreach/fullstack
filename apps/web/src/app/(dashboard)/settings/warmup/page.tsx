"use client";

import { useCallback, useEffect, useState } from "react";
import { getBrowserApiBase } from "@/lib/api/browserBase";
import { describeWarmup, type WarmupDomain } from "@/lib/warmupStatus";

const API_BASE = getBrowserApiBase();

type WarmupStatus = { domains: WarmupDomain[]; overrideActive: boolean; minDays: number; minScore: number };
type WarmupSettings = { hasTeamKey: boolean; hasFallbackKey: boolean; canEdit: boolean };

async function readError(res: Response): Promise<string> {
    try {
        const body = await res.json();
        return body?.error?.message ?? body?.message ?? `Request failed (${res.status})`;
    } catch {
        return `Request failed (${res.status})`;
    }
}

export default function WarmupPage() {
    const [status, setStatus] = useState<WarmupStatus | null>(null);
    const [settings, setSettings] = useState<WarmupSettings | null>(null);
    const [off, setOff] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [notice, setNotice] = useState<string | null>(null);
    const [domain, setDomain] = useState("");
    const [email, setEmail] = useState("");
    const [apiKey, setApiKey] = useState("");
    const [busy, setBusy] = useState(false);

    const load = useCallback(async () => {
        try {
            const [s, c] = await Promise.all([fetch(`${API_BASE}/instantly/warmup`), fetch(`${API_BASE}/settings/instantly`)]);
            if (s.status === 404 || c.status === 404) return setOff(true);
            if (!s.ok) return setError(await readError(s));
            setStatus(await s.json());
            if (c.ok) setSettings(await c.json());
        } catch {
            setError("Could not load warm-up status.");
        }
    }, []);
    useEffect(() => {
        void load();
    }, [load]);

    const send = async (url: string, method: string, body: unknown, done: string): Promise<boolean> => {
        setBusy(true);
        setError(null);
        setNotice(null);
        try {
            const res = await fetch(`${API_BASE}${url}`, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
            if (!res.ok) {
                setError(await readError(res));
                return false;
            }
            setNotice(done);
            await load();
            return true;
        } catch {
            setError("Request failed. Try again.");
            return false;
        } finally {
            setBusy(false);
        }
    };

    if (off) return <p className="text-sm text-muted-foreground">Domain warm-up is not switched on for this workspace yet.</p>;
    const canEdit = settings?.canEdit === true;
    const usingPlatform = settings ? !settings.hasTeamKey && settings.hasFallbackKey : false;

    return (
        <div className="space-y-8">
            <div>
                <h1 className="text-xl font-semibold">Domain warm-up</h1>
                <p className="mt-1 text-sm text-muted-foreground">
                    New sending domains are warmed up first. Campaigns from a domain start automatically once it is ready, so you do not need to tune anything.
                </p>
            </div>
            {error && <p role="alert" className="rounded-md border border-destructive/40 bg-destructive/10 p-3 text-sm text-destructive">{error}</p>}
            {notice && <p role="status" className="rounded-md border border-success/40 bg-success/10 p-3 text-sm text-success">{notice}</p>}

            <section aria-labelledby="warm-domains" className="space-y-3">
                <h2 id="warm-domains" className="text-sm font-medium">Your domains</h2>
                {status && status.domains.length === 0 && <p className="text-sm text-muted-foreground">No domains are being warmed yet. Add one below.</p>}
                {status?.domains.map((d) => (
                    <div key={d.sendingDomain} className="rounded-md border border-border p-4">
                        <p className="font-medium">{d.sendingDomain}</p>
                        <p className="text-sm text-muted-foreground">Warm-up mailbox: {d.warmupEmail}</p>
                        <p className="mt-1 text-sm">{describeWarmup(d, status.minDays)}</p>
                    </div>
                ))}
                {status?.overrideActive && <p className="text-xs text-warning">An admin has switched the warm-up check off for this workspace.</p>}
                {canEdit && status && (
                    <div className="rounded-md border border-border p-4">
                        <p className="text-sm font-medium">Send while a domain is still warming</p>
                        <p className="mt-1 text-sm text-muted-foreground">
                            Off by default. Turning it on lets campaigns send from domains that are not warm yet, which can hurt your sender reputation. Every change is recorded in the audit log.
                        </p>
                        <button
                            type="button"
                            disabled={busy}
                            aria-pressed={status.overrideActive}
                            onClick={() => void send("/settings/instantly", "PUT", { warmupGateOverride: !status.overrideActive }, status.overrideActive ? "Warm-up check is back on." : "Warm-up check is off for this workspace.")}
                            className="mt-3 h-9 rounded-md border border-border px-4 text-sm disabled:opacity-60"
                        >
                            {status.overrideActive ? "Turn the warm-up check back on" : "Turn the warm-up check off"}
                        </button>
                    </div>
                )}
            </section>

            {canEdit && (
                <section aria-labelledby="warm-add" className="space-y-3">
                    <h2 id="warm-add" className="text-sm font-medium">Warm up a domain</h2>
                    <p className="text-sm text-muted-foreground">
                        Create one separate mailbox on the domain (not your sending address), connect it to Instantly, then enter both here.
                        {usingPlatform ? " Warm-up runs on the platform account, so you need no Instantly account of your own." : ""}
                    </p>
                    <form
                        className="flex flex-col gap-2 sm:flex-row"
                        onSubmit={(e) => {
                            e.preventDefault();
                            void send("/instantly/warmup", "POST", { sendingDomain: domain, warmupEmail: email }, "Warm-up requested. Status updates within a few hours.");
                        }}
                    >
                        <input aria-label="Sending domain" required placeholder="send.example.com" value={domain} onChange={(e) => setDomain(e.target.value)} className="h-9 flex-1 rounded-md border border-border bg-background px-3 text-sm" />
                        <input aria-label="Warm-up mailbox" required type="email" placeholder="warm@example.com" value={email} onChange={(e) => setEmail(e.target.value)} className="h-9 flex-1 rounded-md border border-border bg-background px-3 text-sm" />
                        <button disabled={busy} className="h-9 rounded-md bg-primary px-4 text-sm text-primary-foreground disabled:opacity-60">Start warm-up</button>
                    </form>
                </section>
            )}

            {canEdit && (
                <details className="rounded-md border border-border p-4">
                    <summary className="cursor-pointer text-sm font-medium">Advanced: use your own Instantly account</summary>
                    <p className="mt-2 text-sm text-muted-foreground">
                        {settings?.hasTeamKey ? "Your own key is in use." : "The platform account is in use."} The key is stored encrypted and never shown again.
                    </p>
                    <form
                        className="mt-3 flex flex-col gap-2 sm:flex-row"
                        onSubmit={(e) => {
                            e.preventDefault();
                            void send("/settings/instantly", "PUT", { apiKey }, "Your Instantly key was saved.").then((ok) => ok && setApiKey(""));
                        }}
                    >
                        <input aria-label="Instantly API key" required type="password" autoComplete="off" value={apiKey} onChange={(e) => setApiKey(e.target.value)} className="h-9 flex-1 rounded-md border border-border bg-background px-3 text-sm" />
                        <button disabled={busy} className="h-9 rounded-md border border-border px-4 text-sm disabled:opacity-60">Save key</button>
                        {settings?.hasTeamKey && (
                            <button type="button" disabled={busy} onClick={() => void send("/settings/instantly", "PUT", { apiKey: null }, "Back on the platform account.")} className="h-9 rounded-md border border-border px-4 text-sm disabled:opacity-60">
                                Use platform account
                            </button>
                        )}
                    </form>
                </details>
            )}
        </div>
    );
}
