"use client";

import { useState, useEffect } from "react";
import { Card } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { getBrowserApiBase } from "@/lib/api/browserBase";

export default function ObservabilityPage() {
    const [data, setData] = useState<any>(null);
    const [range, setRange] = useState("1h");
    const [attempt, setAttempt] = useState(0);

    const [error, setError] = useState("");

    useEffect(() => {
        setError("");
        setData(null);
        fetch(`${getBrowserApiBase()}/admin/observability?range=${range}`)
            .then((res) => {
                if (!res.ok) throw new Error(`The server answered ${res.status}`);
                return res.json();
            })
            .then((d) => {
                setData(d);
            })
            .catch((err) => setError(err instanceof Error ? err.message : "Could not load metrics"));
    }, [range, attempt]);

    return (
        <div className="p-6">
            <h1 className="text-2xl font-bold mb-4">System Observability</h1>
            <Card className="p-4">
                <div className="flex gap-2 mb-4">
                    {["1h", "6h", "24h", "7d"].map((r) => (
                        <Badge
                            key={r}
                            className="cursor-pointer"
                            variant={range === r ? "default" : "outline"}
                            onClick={() => setRange(r)}
                        >
                            {r}
                        </Badge>
                    ))}
                </div>
                {error ? (
                    <p role="alert" className="text-sm text-destructive">Could not load metrics. {error}.{" "}
                        <button type="button" className="underline" onClick={() => setAttempt((n) => n + 1)}>Retry</button>
                    </p>
                ) : data ? (
                    <pre className="bg-muted p-4 rounded text-xs overflow-auto">
                        {JSON.stringify(data, null, 2)}
                    </pre>
                ) : (
                    <p>Loading metrics...</p>
                )}
            </Card>
        </div>
    );
}
