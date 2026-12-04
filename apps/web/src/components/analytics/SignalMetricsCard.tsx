"use client";

import { useEffect, useState } from "react";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { getBrowserApiUrl } from "@/lib/api/browserBase";

type Month = {
    month: string;
    leads: { percent: number | null };
    followUp: { medianHours: number | null; p75Hours: number | null };
};

const shown = (value: number | null, unit: string) => (value === null ? "Not enough data" : `${Math.round(value * 10) / 10}${unit}`);

// Renders nothing unless the API answers, which it does only while the moat_metrics switch is on.
export function SignalMetricsCard() {
    const [months, setMonths] = useState<Month[] | null>(null);

    useEffect(() => {
        fetch(getBrowserApiUrl("/analytics/moat"))
            .then((res) => (res.ok ? res.json() : null))
            .then((json) => setMonths(json?.months ?? null))
            .catch(() => setMonths(null));
    }, []);

    if (!months) return null;

    return (
        <Card className="bg-card border-border">
            <CardHeader>
                <CardTitle className="text-foreground">Signal to follow-up</CardTitle>
                <CardDescription className="text-muted-foreground">
                    Time from a lead&apos;s first signal to its first approved message, and leads traced to a campaign signal.
                </CardDescription>
            </CardHeader>
            <CardContent>
                <table className="w-full text-sm text-left">
                    <thead className="text-muted-foreground">
                        <tr><th className="py-1">Month</th><th>Median</th><th>75th percentile</th><th>Leads traced</th></tr>
                    </thead>
                    <tbody className="text-foreground">
                        {months.map((m) => (
                            <tr key={m.month} className="border-t border-border">
                                <td className="py-1">{m.month}</td>
                                <td>{shown(m.followUp.medianHours, " h")}</td>
                                <td>{shown(m.followUp.p75Hours, " h")}</td>
                                <td>{shown(m.leads.percent, "%")}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </CardContent>
        </Card>
    );
}
