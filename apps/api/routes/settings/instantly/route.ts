import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getCurrentContextFromRequest } from "@/lib/auth";
import { APIError, handleAPIError } from "@/lib/apiResponse";
import { prisma } from "@/lib/db";
import { dispatchAuditWebhook, writeAuditLog } from "@/lib/governance/audit";
import { checkTeamPermission, TeamRole } from "@/lib/permissions";
import { parseBody } from "@/lib/validation/parseBody";
import { instantlyWarmupEnabled, warmupThresholds } from "@/modules/instantly-warmup/service";
import { encryptInstantlyKey } from "@/modules/instantly-warmup/secrets";

// Instantly is used only to warm a separate mailbox per sending domain. Off unless INSTANTLY_WARMUP_ENABLED is set.
const schema = z.object({
    // A new key, or null to remove the team's own key (the INSTANTLY_API_KEY fallback then applies).
    apiKey: z.string().trim().min(10).max(500).nullable().optional(),
    warmupGateOverride: z.boolean().optional(),
});

export async function GET(request: NextRequest) {
    try {
        if (!instantlyWarmupEnabled()) throw new APIError("Not found", 404, "NOT_FOUND");
        const { userId, teamId } = await getCurrentContextFromRequest(request);
        if (!userId || !teamId) throw new APIError("Unauthorized", 401, "UNAUTHORIZED");
        if (!await checkTeamPermission(userId, teamId, TeamRole.VIEWER)) throw new APIError("Team access required", 403, "FORBIDDEN");
        const [settings, canEdit] = await Promise.all([
            prisma.instantlyWarmupSettings.findUnique({ where: { teamId } }),
            checkTeamPermission(userId, teamId, TeamRole.ADMIN),
        ]);
        // The key itself is never returned.
        return NextResponse.json({
            hasTeamKey: Boolean(settings?.encryptedApiKey),
            hasFallbackKey: Boolean(process.env["INSTANTLY_API_KEY"]),
            warmupGateOverride: settings?.warmupGateOverride === true,
            ...warmupThresholds(),
            canEdit,
        });
    } catch (error) {
        return handleAPIError(error);
    }
}

export async function PUT(request: NextRequest) {
    try {
        if (!instantlyWarmupEnabled()) throw new APIError("Not found", 404, "NOT_FOUND");
        const { userId, teamId } = await getCurrentContextFromRequest(request);
        if (!userId || !teamId) throw new APIError("Unauthorized", 401, "UNAUTHORIZED");
        if (!await checkTeamPermission(userId, teamId, TeamRole.ADMIN)) throw new APIError("Admin access required", 403, "FORBIDDEN");
        const parsed = await parseBody(request, schema);
        if (!parsed.ok) return parsed.response;
        const { apiKey, warmupGateOverride } = parsed.data;

        const data: { encryptedApiKey?: string | null; warmupGateOverride?: boolean; overrideBy?: string | null; overrideAt?: Date | null } = {};
        if (apiKey !== undefined) data.encryptedApiKey = apiKey === null ? null : encryptInstantlyKey(apiKey);
        if (warmupGateOverride !== undefined) {
            data.warmupGateOverride = warmupGateOverride;
            data.overrideBy = warmupGateOverride ? userId : null;
            data.overrideAt = warmupGateOverride ? new Date() : null;
        }
        const audits = [
            ...(apiKey !== undefined ? [{ action: apiKey === null ? "INSTANTLY_KEY_REMOVED" : "INSTANTLY_KEY_SET", metadata: {} }] : []),
            ...(warmupGateOverride !== undefined ? [{ action: warmupGateOverride ? "INSTANTLY_WARMUP_OVERRIDE_ENABLED" : "INSTANTLY_WARMUP_OVERRIDE_DISABLED", metadata: {} }] : []),
        ];

        const logs = await prisma.$transaction(async (tx) => {
            await tx.instantlyWarmupSettings.upsert({ where: { teamId }, create: { teamId, ...data }, update: data });
            const written = [];
            for (const audit of audits) {
                const params = { actorId: userId, orgId: teamId, entity: "InstantlyWarmupSettings", entityId: teamId, ...audit };
                written.push({ log: await writeAuditLog(tx, params), params });
            }
            return written;
        });
        for (const { log, params } of logs) await dispatchAuditWebhook(log, params);
        return NextResponse.json({ ok: true });
    } catch (error) {
        return handleAPIError(error);
    }
}
