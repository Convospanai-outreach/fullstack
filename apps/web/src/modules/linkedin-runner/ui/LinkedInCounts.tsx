"use client";

import { useEffect, useState } from "react";
import { GlassCard } from "@/components/ui/GlassCard";
import { getBrowserApiBase } from "@/lib/api/browserBase";

type Counts = { invites: number; accepted: number; replies: number };
type Queue = { week: Counts; month: Counts; weeklyInviteCap: number };

// What the signed-in person logged from the extension.
export function LinkedInCounts() {
    const [queue, setQueue] = useState<Queue | null>(null);
    const [problem, setProblem] = useState("");

    useEffect(() => {
        fetch(getBrowserApiBase() + "/linkedin-queue")
            .then((response) => (response.ok ? response.json() : Promise.reject(response.status)))
            .then(setQueue)
            .catch((status) => setProblem(status === 409 ? "Choose a workspace to see your counts." : "Couldn't load your counts."));
    }, []);

    return (
        <GlassCard className="p-6">
            <h2 className="text-lg font-semibold text-foreground">Your LinkedIn activity</h2>
            {queue ? (
                <>
                    <table className="mt-3 w-full text-left text-sm text-foreground">
                        <thead className="text-xs text-muted-foreground">
                            <tr><th className="py-1 font-medium">Period</th><th className="font-medium">Invitations</th><th className="font-medium">Accepted</th><th className="font-medium">Replies</th></tr>
                        </thead>
                        <tbody>
                            {([["Last 7 days", queue.week], ["Last 30 days", queue.month]] as const).map(([label, counts]) => (
                                <tr key={label}><td className="py-1">{label}</td><td>{counts.invites}</td><td>{counts.accepted}</td><td>{counts.replies}</td></tr>
                            ))}
                        </tbody>
                    </table>
                    <p className="mt-3 text-xs text-muted-foreground">
                        Weekly invitation limit: {queue.weeklyInviteCap}. Change it on the Due tab in the extension.
                    </p>
                </>
            ) : (
                <p className="mt-3 text-sm text-muted-foreground">{problem || "Loading..."}</p>
            )}
        </GlassCard>
    );
}
