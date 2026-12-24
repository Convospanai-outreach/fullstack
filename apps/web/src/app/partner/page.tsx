"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

type PartnerLinkRow = { code: string; label: string | null; status: string; createdAt: string; clicks: number; signups: number };
type Dashboard = { partner: { name: string }; links: PartnerLinkRow[] };

// A partner's own page: their referral links with clicks and new workspaces. Counts only.
export default function PartnerDashboardPage() {
    const [data, setData] = useState<Dashboard | null>(null);
    const [failed, setFailed] = useState(false);
    const [copied, setCopied] = useState<string | null>(null);

    useEffect(() => {
        (async () => {
            const res = await fetch("/api/partner/dashboard", { cache: "no-store" }).catch(() => null);
            if (res?.status === 401) {
                window.location.assign("/partner/login");
                return;
            }
            if (!res?.ok) {
                setFailed(true);
                return;
            }
            setData((await res.json()) as Dashboard);
        })();
    }, []);

    const signOut = async () => {
        await fetch("/api/partner/logout", { method: "POST" }).catch(() => null);
        window.location.assign("/partner/login");
    };

    const copy = async (url: string) => {
        try {
            await navigator.clipboard.writeText(url);
            setCopied(url);
        } catch {
            setCopied(null);
        }
    };

    if (failed) return <p className="p-8 text-sm text-foreground">Couldn&apos;t load your partner page. Try again in a minute.</p>;
    if (!data) return <p className="p-8 text-sm text-muted-foreground">Loading...</p>;

    const origin = typeof window === "undefined" ? "" : window.location.origin;
    const totals = data.links.reduce((sum, link) => ({ clicks: sum.clicks + link.clicks, signups: sum.signups + link.signups }), { clicks: 0, signups: 0 });

    return (
        <div className="min-h-screen bg-background px-4 py-10 text-foreground">
            <div className="mx-auto max-w-3xl">
                <div className="flex items-center justify-between gap-4">
                    <div>
                        <h1 className="text-xl font-semibold">Partner page</h1>
                        <p className="text-sm text-muted-foreground">{data.partner.name}</p>
                    </div>
                    <Button type="button" variant="outline" onClick={() => void signOut()}>Sign out</Button>
                </div>

                <div className="mt-6 grid grid-cols-2 gap-3">
                    <div className="border border-border bg-card p-4">
                        <p className="text-xs text-muted-foreground">Clicks (last 60 days)</p>
                        <p className="text-2xl font-semibold">{totals.clicks}</p>
                    </div>
                    <div className="border border-border bg-card p-4">
                        <p className="text-xs text-muted-foreground">New workspaces</p>
                        <p className="text-2xl font-semibold">{totals.signups}</p>
                    </div>
                </div>

                <h2 className="mt-8 text-sm font-semibold">Your links</h2>
                {data.links.length === 0 ? (
                    <p className="mt-2 text-sm text-muted-foreground">No links yet. Ask your CraftMyFunnel contact for one.</p>
                ) : (
                    <div className="mt-2 overflow-x-auto border border-border">
                        <table className="w-full text-sm">
                            <thead className="bg-card text-left text-xs text-muted-foreground">
                                <tr>
                                    <th className="px-3 py-2 font-medium">Link</th>
                                    <th className="px-3 py-2 font-medium">Clicks (60 days)</th>
                                    <th className="px-3 py-2 font-medium">New workspaces</th>
                                    <th className="px-3 py-2 font-medium"><span className="sr-only">Actions</span></th>
                                </tr>
                            </thead>
                            <tbody>
                                {data.links.map((link) => {
                                    const url = `${origin}/r/${link.code}`;
                                    const active = link.status === "active";
                                    return (
                                        <tr key={link.code} className="border-t border-border">
                                            <td className="px-3 py-2">
                                                {link.label && <div className="font-medium">{link.label}</div>}
                                                <div className={active ? "break-all" : "break-all text-muted-foreground line-through"}>{url}</div>
                                                {!active && <div className="text-xs text-muted-foreground">Turned off</div>}
                                            </td>
                                            <td className="px-3 py-2">{link.clicks}</td>
                                            <td className="px-3 py-2">{link.signups}</td>
                                            <td className="px-3 py-2 text-right">
                                                {active && (
                                                    <Button type="button" variant="outline" size="sm" onClick={() => void copy(url)}>
                                                        {copied === url ? "Copied" : "Copy"}
                                                    </Button>
                                                )}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                )}
                <p className="mt-4 text-xs text-muted-foreground">
                    A new workspace counts when someone new signs up through your link and creates their own workspace. Clicks that didn't lead to a new workspace are removed after 60 days.
                </p>
            </div>
        </div>
    );
}
