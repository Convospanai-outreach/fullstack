import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentContextFromRequest } from "@/lib/auth";
import { APIError, handleAPIError } from "@/lib/apiResponse";
import { prisma } from "@/lib/db";
import { dispatchAuditWebhook, writeAuditLog } from "@/lib/governance/audit";
import { checkTeamPermission, TeamRole } from "@/lib/permissions";
import { warmupSendHold } from "@/lib/preSendCheck";
import { parseBody } from "@/lib/validation/parseBody";
import { InstantlyError } from "@/modules/instantly-warmup/client";
import { instantlyWarmupEnabled, startDomainWarmup, warmupThresholds } from "@/modules/instantly-warmup/service";

const domainPattern = /^(?!-)[a-z0-9-]{1,63}(\.[a-z0-9-]{1,63})+$/i;
const schema = z.object({
    sendingDomain: z.string().trim().toLowerCase().regex(domainPattern),
    // The separate Instantly mailbox that warms this domain. Never the Resend sending address.
    warmupEmail: z.string().trim().toLowerCase().email().max(320),
});

// Warm-up status for each tracked sending domain.
export async function GET(request: NextRequest) {
    try {
        if (!instantlyWarmupEnabled()) throw new APIError("Not found", 404, "NOT_FOUND");
        const { userId, teamId } = await getCurrentContextFromRequest(request);
        if (!userId || !teamId) throw new APIError("Unauthorized", 401, "UNAUTHORIZED");
        if (!await checkTeamPermission(userId, teamId, TeamRole.VIEWER)) throw new APIError("Team access required", 403, "FORBIDDEN");
        const [rows, settings] = await Promise.all([
            prisma.instantlyWarmupDomain.findMany({ where: { teamId }, orderBy: { sendingDomain: "asc" } }),
            prisma.instantlyWarmupSettings.findUnique({ where: { teamId }, select: { warmupGateOverride: true } }),
        ]);
        const now = new Date();
        const thresholds = warmupThresholds();
        return NextResponse.json({
            domains: rows.map((row) => ({
                sendingDomain: row.sendingDomain,
                warmupEmail: row.warmupEmail,
                warmupStartedAt: row.warmupStartedAt,
                lastHealthScore: row.lastHealthScore,
                lastSyncedAt: row.lastSyncedAt,
                hold: warmupSendHold({ warmupStartedAt: row.warmupStartedAt, lastHealthScore: row.lastHealthScore, now, override: false, ...thresholds }),
            })),
            overrideActive: settings?.warmupGateOverride === true,
            ...thresholds,
        });
    } catch (error) {
        return handleAPIError(error);
    }
}

// Tracks the domain's warm-up mailbox and asks Instantly to start warming it.
export async function POST(request: NextRequest) {
    try {
        if (!instantlyWarmupEnabled()) throw new APIError("Not found", 404, "NOT_FOUND");
        const { userId, teamId } = await getCurrentContextFromRequest(request);
        if (!userId || !teamId) throw new APIError("Unauthorized", 401, "UNAUTHORIZED");
        if (!await checkTeamPermission(userId, teamId, TeamRole.ADMIN)) throw new APIError("Admin access required", 403, "FORBIDDEN");
        const parsed = await parseBody(request, schema);
        if (!parsed.ok) return parsed.response;
        const { sendingDomain, warmupEmail } = parsed.data;
        let result;
        try {
            result = await startDomainWarmup(teamId, sendingDomain, warmupEmail);
        } catch (error) {
            if (error instanceof InstantlyError) throw new APIError("Instantly could not start warm-up. Check the API key and that the mailbox is added in Instantly.", 502, "INSTANTLY_ERROR");
            throw error;
        }
        if (!result.ok) {
            if (result.reason === "DOMAIN_MISMATCH") throw new APIError("The warm-up mailbox must be on the same domain it warms", 400, "WARMUP_EMAIL_DOMAIN_MISMATCH");
            if (result.reason === "MAILBOX_IN_USE") throw new APIError("That warm-up mailbox is already used by another workspace", 409, "MAILBOX_IN_USE");
            if (result.reason === "MAILBOX_NOT_IN_INSTANTLY") throw new APIError("That mailbox is not in the Instantly account yet. Add it there first.", 409, "MAILBOX_NOT_IN_INSTANTLY");
            throw new APIError("Warm-up is not set up yet. Add an Instantly API key or ask support to switch the shared account on.", 409, "INSTANTLY_KEY_MISSING");
        }
        const params = { actorId: userId, orgId: teamId, action: "INSTANTLY_WARMUP_REQUESTED", entity: "InstantlyWarmupDomain", entityId: sendingDomain, metadata: { warmupEmail } };
        await dispatchAuditWebhook(await writeAuditLog(prisma, params), params);
        return NextResponse.json({ ok: true, queued: true });
    } catch (error) {
        return handleAPIError(error);
    }
}
