export type WarmupDomain = {
    sendingDomain: string;
    warmupEmail: string;
    warmupStartedAt: string | null;
    lastHealthScore: number | null;
    lastSyncedAt: string | null;
    hold: { code: string; message: string } | null;
};

const DAY_MS = 86_400_000;

// One plain sentence per domain, with the date it is expected to be ready.
export function describeWarmup(domain: WarmupDomain, minDays: number, now = new Date()): string {
    if (!domain.warmupStartedAt) return "Waiting for Instantly to start warming this mailbox.";
    const day = Math.floor((now.getTime() - new Date(domain.warmupStartedAt).getTime()) / DAY_MS) + 1;
    if (!domain.hold) return `Ready to send. Warm-up day ${day}${domain.lastHealthScore !== null ? `, score ${domain.lastHealthScore}` : ""}.`;
    if (domain.hold.code === "WARMUP_TOO_YOUNG") {
        const ready = new Date(new Date(domain.warmupStartedAt).getTime() + minDays * DAY_MS);
        return `Warming, day ${day} of ${minDays}. Ready around ${ready.toLocaleDateString()}.`;
    }
    return `Warming, day ${day}. Health score ${domain.lastHealthScore ?? "unknown"} is below the minimum. Sending resumes when it recovers.`;
}
