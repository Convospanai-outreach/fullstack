import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";
import { warmupSendHold } from "@/lib/preSendCheck";
import { enableWarmup, getWarmupHealth, listAccounts } from "./client";
import { decryptInstantlyKey } from "./secrets";

// Instantly is used ONLY to warm a separate mailbox per sending domain. Campaigns are never sent through it,
// and Resend is never added to Instantly. Everything here is off unless INSTANTLY_WARMUP_ENABLED is set.
export function instantlyWarmupEnabled(): boolean {
    const flag = process.env["INSTANTLY_WARMUP_ENABLED"];
    return flag === "true" || flag === "on";
}

export function warmupThresholds() {
    const days = parseInt(process.env["WARMUP_MIN_DAYS"] || "", 10);
    const score = parseInt(process.env["WARMUP_MIN_SCORE"] || "", 10);
    return { minDays: Number.isFinite(days) && days >= 0 ? days : 14, minScore: Number.isFinite(score) && score >= 0 ? score : 90 };
}

export const domainOf = (email: string) => email.split("@")[1]?.trim().toLowerCase() ?? "";

// The team's own key wins; INSTANTLY_API_KEY is the fallback.
export async function resolveInstantlyKey(teamId: string): Promise<string | undefined> {
    const settings = await prisma.instantlyWarmupSettings.findUnique({ where: { teamId }, select: { encryptedApiKey: true } });
    return decryptInstantlyKey(settings?.encryptedApiKey) ?? (process.env["INSTANTLY_API_KEY"] || undefined);
}

// Reads each tracked warm-up mailbox's state and health back from Instantly. Returns the rows updated.
export async function syncTeamWarmup(teamId: string, now = new Date()): Promise<number> {
    const apiKey = await resolveInstantlyKey(teamId);
    if (!apiKey) return 0;
    const rows = await prisma.instantlyWarmupDomain.findMany({ where: { teamId } });
    if (rows.length === 0) return 0;
    const accounts = new Map((await listAccounts(apiKey)).map((account) => [account.email, account]));
    const emails = rows.map((row) => row.warmupEmail.toLowerCase()).filter((email) => accounts.has(email));
    const health = new Map((await getWarmupHealth(apiKey, emails)).map((entry) => [entry.email, entry.healthScore]));
    let updated = 0;
    for (const row of rows) {
        const email = row.warmupEmail.toLowerCase();
        const account = accounts.get(email);
        if (!account) continue;
        const score = health.get(email);
        await prisma.instantlyWarmupDomain.update({
            where: { id: row.id },
            data: {
                warmupStartedAt: account.warmupStartedAt ?? row.warmupStartedAt,
                lastHealthScore: score === null || score === undefined ? row.lastHealthScore : Math.round(score),
                lastSyncedAt: now,
            },
        });
        updated++;
    }
    return updated;
}

// Worker tick. Skips silently when the flag is off; one team's failure does not stop the others.
export async function syncAllInstantlyWarmup(): Promise<{ teams: number; rows: number }> {
    if (!instantlyWarmupEnabled()) return { teams: 0, rows: 0 };
    const teams = await prisma.instantlyWarmupDomain.findMany({ distinct: ["teamId"], select: { teamId: true } });
    let rows = 0;
    for (const { teamId } of teams) {
        try {
            rows += await syncTeamWarmup(teamId);
        } catch (error) {
            logger.warn("[InstantlyWarmup] Sync failed for a team", { teamId, error: error instanceof Error ? error.message : String(error) });
        }
    }
    return { teams: teams.length, rows };
}

// Tracks a domain's warm-up mailbox and asks Instantly to start warming it. Queued, not confirmed: the sync tick
// reads the real state back.
export async function startDomainWarmup(teamId: string, sendingDomain: string, warmupEmail: string) {
    const apiKey = await resolveInstantlyKey(teamId);
    if (!apiKey) return { ok: false as const, reason: "NO_API_KEY" as const };
    const domain = sendingDomain.trim().toLowerCase();
    const email = warmupEmail.trim().toLowerCase();
    // The warm-up mailbox must sit on the domain it vouches for, or its health would release sends for another domain.
    if (domainOf(email) !== domain) return { ok: false as const, reason: "DOMAIN_MISMATCH" as const };
    // With the shared platform account, a warm-up mailbox is one team's alone.
    const taken = await prisma.instantlyWarmupDomain.findUnique({ where: { warmupEmail: email }, select: { teamId: true } });
    if (taken && taken.teamId !== teamId) return { ok: false as const, reason: "MAILBOX_IN_USE" as const };
    // Enabling a mailbox Instantly does not have would "queue" forever. Say so now instead.
    const accounts = await listAccounts(apiKey);
    if (!accounts.some((account) => account.email === email)) return { ok: false as const, reason: "MAILBOX_NOT_IN_INSTANTLY" as const };
    const existing = await prisma.instantlyWarmupDomain.findUnique({ where: { teamId_sendingDomain: { teamId, sendingDomain: domain } }, select: { warmupEmail: true } });
    // A replaced mailbox starts from zero: the old one's age and score say nothing about the new one.
    const replaced = existing !== null && existing.warmupEmail !== email;
    await prisma.instantlyWarmupDomain.upsert({
        where: { teamId_sendingDomain: { teamId, sendingDomain: domain } },
        create: { teamId, sendingDomain: domain, warmupEmail: email },
        update: { warmupEmail: email, ...(replaced ? { warmupStartedAt: null, lastHealthScore: null, lastSyncedAt: null } : {}) },
    });
    await enableWarmup(apiKey, [email]);
    return { ok: true as const };
}

// Why a Resend send from this mailbox must wait, or null to send. Never throws: if the state cannot be read the
// send goes ahead, as it did before this gate existed. A domain with no tracked warm-up is not held.
export async function warmupHoldForMailbox(teamId: string, mailboxEmail: string, now = new Date()): Promise<{ code: string; message: string } | null> {
    if (!instantlyWarmupEnabled()) return null;
    try {
        const sendingDomain = domainOf(mailboxEmail);
        const [row, settings] = await Promise.all([
            prisma.instantlyWarmupDomain.findUnique({ where: { teamId_sendingDomain: { teamId, sendingDomain } } }),
            prisma.instantlyWarmupSettings.findUnique({ where: { teamId }, select: { warmupGateOverride: true } }),
        ]);
        if (!row) return null;
        const override = settings?.warmupGateOverride === true;
        const hold = warmupSendHold({ warmupStartedAt: row.warmupStartedAt, lastHealthScore: row.lastHealthScore, now, override: false, ...warmupThresholds() });
        if (hold && override) logger.warn("[InstantlyWarmup] Send allowed by team admin override", { teamId, sendingDomain, code: hold.code });
        return override ? null : hold;
    } catch (error) {
        logger.warn("[InstantlyWarmup] Warm-up gate skipped", { teamId, error: error instanceof Error ? error.message : String(error) });
        return null;
    }
}
