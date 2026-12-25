import { NextRequest, NextResponse } from "next/server";
import { getCurrentContext } from "@/lib/auth";
import { checkTeamPermission, TeamRole } from "@/lib/permissions";
import { createLeadSchema } from "@/lib/validation/schemas";
import { tryNormalizeDomain } from "@/lib/crm/domain";
import { linkedInForStorage } from "@/lib/crm/linkedin";
import { isOptedOutStatus } from "@/lib/leadOptOut";
import { recordCaptureConsent } from "@/modules/governance/captureConsent";
import { stagePatch } from "../../../../../../packages/db/leadStage";

export const dynamic = "force-dynamic";

/** Adding a lead again never moves it back. A closed lead stays as it was closed: adding it again does not reopen it. */
function stageSent(saved: { pipelineState: string; hotAt: Date | null } | null, sent: string, userId: string) {
    if (saved?.pipelineState === "CLOSED_LOST") return null;
    return stagePatch(saved ?? {}, sent, { cause: "PERSON", why: "set when the lead was added", userId });
}

function jsonError(message: string, status: number, code: string) {
    return NextResponse.json({ error: message, code }, { status });
}

export async function GET(req: NextRequest) {
    try {
        const { userId, teamId } = await getCurrentContext();
        if (!userId || !teamId) return jsonError("Unauthorized", 401, "UNAUTHORIZED");

        const { prisma } = await import("@/lib/db");
        const { searchParams } = new URL(req.url);
        const search = searchParams.get("search")?.trim() || "";
        const status = searchParams.get("status")?.trim() || "";
        const channelFilter = searchParams.get("channelFilter")?.trim() || "";
        const pipelineState = searchParams.get("pipelineState")?.trim() || "";
        const unassignedOnly = searchParams.get("unassignedOnly") === "true";
        const domainParam = searchParams.get("domain")?.trim() || "";
        const limit = Math.min(Number.parseInt(searchParams.get("limit") || "100", 10) || 100, 500);
        const offset = Number.parseInt(searchParams.get("offset") || "0", 10) || 0;

        const where: any = { teamId };
        if (search) {
            where.OR = [
                { fullName: { contains: search, mode: "insensitive" } },
                { email: { contains: search, mode: "insensitive" } },
                { company: { contains: search, mode: "insensitive" } },
            ];
        }
        if (status) where.status = status;
        if (channelFilter === "linkedin_captured_not_contacted") {
            where.channelStatuses = { some: { channel: "LINKEDIN", status: { in: ["CAPTURED", "DRAFTED"] } } };
        }
        if (pipelineState) where.pipelineState = pipelineState;
        if (unassignedOnly) where.campaignId = null;
        if (domainParam) {
            const domain = tryNormalizeDomain(domainParam);
            if (domain) where.domain = domain;
        }

        const [leads, total] = await Promise.all([
            prisma.lead.findMany({
                where,
                take: limit,
                skip: offset,
                orderBy: [{ updatedAt: "desc" }, { id: "desc" }], // imported leads share one time; without the id, pages could repeat or skip them
                include: { channelStatuses: true },
            }),
            prisma.lead.count({ where }),
        ]);

        return NextResponse.json({ leads, total });
    } catch (error) {
        console.error("[api:leads:get]", error);
        return jsonError("Lead list is temporarily unavailable.", 503, "LEADS_QUERY_FAILED");
    }
}

export async function POST(req: NextRequest) {
    try {
        const { userId, teamId } = await getCurrentContext();
        if (!userId || !teamId) return jsonError("Unauthorized", 401, "UNAUTHORIZED");
        if (!(await checkTeamPermission(userId, teamId, TeamRole.MEMBER))) return jsonError("Insufficient permissions", 403, "FORBIDDEN");

        const body = await req.json();
        const validation = createLeadSchema.safeParse(body);
        if (!validation.success) {
            return NextResponse.json({
                error: "Invalid lead input",
                code: "VALIDATION_ERROR",
                issues: validation.error.issues.map((issue) => ({ path: issue.path, message: issue.message })),
            }, { status: 400 });
        }

        const { prisma } = await import("@/lib/db");
        // A whitespace-only field is one the caller did not fill in.
        const filled = Object.fromEntries(
            Object.entries(validation.data).filter(([, value]) => typeof value !== "string" || value.trim()),
        ) as typeof validation.data;
        const data = { ...filled, linkedIn: linkedInForStorage(filled.linkedIn) };
        if (!data.email && !data.linkedIn) {
            return jsonError("Either email or LinkedIn URL is required.", 400, "VALIDATION_ERROR");
        }

        const existing = await prisma.lead.findFirst({
            where: {
                teamId,
                OR: [
                    ...(data.email ? [{ email: data.email }] : []),
                    ...(data.linkedIn ? [{ linkedIn: data.linkedIn }] : []),
                ],
            },
        });

        // campaignId is caller-supplied - verify it actually belongs to this team
        // before linking any lead to it, or a caller could attach their leads to
        // (and pollute the stats/leadList of) another tenant's campaign.
        let campaignId = data.campaignId ?? null;
        if (campaignId) {
            const campaign = await prisma.campaign.findFirst({ where: { id: campaignId, teamId }, select: { id: true } });
            if (!campaign) campaignId = null;
        }

        // The schema fills in defaults for status, stage and value. They are for new leads: adding a saved lead
        // again changes only what the caller sent, and never replaces a do-not-contact status.
        const sent = (field: string) => body[field] !== undefined;
        const keepStatus = existing && (!sent("status") || isOptedOutStatus(existing.status));
        const move = existing && !sent("pipelineState") ? null : stageSent(existing, data.pipelineState, userId);

        const leadData: any = {
            fullName: data.fullName || existing?.fullName || null,
            email: data.email || existing?.email || null,
            linkedIn: data.linkedIn || existing?.linkedIn || null,
            phone: data.phone || existing?.phone || null,
            company: data.company || existing?.company || null,
            jobTitle: data.jobTitle || existing?.jobTitle || null,
            location: data.location || existing?.location || null,
            status: keepStatus ? existing.status : data.status,
            // Left out when the stage does not change, so a move made since the read is not undone.
            ...(existing ? {} : { pipelineState: "COLD" }),
            ...move,
            tags: data.tags?.length ? data.tags : existing?.tags || [],
            crmId: data.crmId || existing?.crmId || null,
            value: existing && !sent("value") ? existing.value : data.value,
            campaignId: campaignId ?? existing?.campaignId ?? null,
            teamId,
            updatedAt: new Date(),
        };

        // The update fails if the status changed since it was read, so an opt-out arriving in between is not overwritten.
        // The same for the stage, when this write moves it.
        const lead = existing
            ? await prisma.lead.update({
                where: { id: existing.id, status: existing.status, ...(move ? { pipelineState: existing.pipelineState } : {}) },
                data: leadData,
            })
            : await prisma.lead.create({ data: leadData });

        // Consent asserted by the person adding the lead goes on the ledger; nothing asserted writes nothing.
        if (data.consentObtained === true) {
            await recordCaptureConsent({
                leadId: lead.id,
                userId,
                channel: "EMAIL",
                notes: "Consent recorded by a team member when adding the lead",
                proof: data.consentProof?.trim() || "Recorded by a team member when the lead was added",
            });
        }

        return NextResponse.json(lead, { status: existing ? 200 : 201 });
    } catch (error) {
        console.error("[api:leads:post]", error);
        return jsonError("Lead could not be saved.", 503, "LEAD_SAVE_FAILED");
    }
}
