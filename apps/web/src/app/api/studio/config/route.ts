import { NextRequest, NextResponse } from "next/server";
import { getCurrentContext } from "@/lib/auth";
import { checkTeamPermission, TeamRole } from "@/lib/permissions";

const STUDIO_TEXT_FIELDS = [
    "language",
    "market",
    "audience",
    "campaignObjective",
    "audienceNeeds",
    "deckTitle",
    "presentationGoal",
    "slideOutline",
    "contentRequirements",
] as const;
const MAX_TEXT_LENGTH = 5000;

// The Studio form's own fields, the only ones read or saved here - aiConfig is a
// shared JSON blob that also stores smtpConfig and AI provider credentials, so it
// must never be returned, or the request body spread into it, wholesale.
const STUDIO_FIELDS = ["formality", "directness", "talkingPoints", "avoidWords", ...STUDIO_TEXT_FIELDS] as const;

function pickStudioFields(source: Record<string, unknown>) {
    const data: Record<string, unknown> = {};
    for (const key of STUDIO_FIELDS) {
        if (key in source) data[key] = source[key];
    }
    return data;
}

export async function POST(req: NextRequest) {
    const ctx = await getCurrentContext();
    if (!ctx.userId || !ctx.teamId) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }
    if (!(await checkTeamPermission(ctx.userId, ctx.teamId, TeamRole.MEMBER))) {
        return NextResponse.json({ error: "Insufficient permissions" }, { status: 403 });
    }

    try {
        const body = await req.json();
        const data = pickStudioFields(body || {});
        const invalid = STUDIO_TEXT_FIELDS.find((key) => {
            const value = data[key];
            return value !== undefined && (typeof value !== "string" || value.length > MAX_TEXT_LENGTH);
        });
        if (invalid) {
            // The page shows this message, so "audienceNeeds" becomes "audience needs".
            const name = invalid.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`);
            return NextResponse.json({ error: `The ${name} field must be text of at most ${MAX_TEXT_LENGTH} characters` }, { status: 400 });
        }
        const { prisma } = await import("@/lib/db");

        // aiConfig is a single shared JSON blob that also holds smtpConfig and AI
        // provider credentials (set during /setup) - merge into it rather than
        // replacing it wholesale, or saving studio tone preferences here would
        // silently wipe out the team's mailbox/API key config.
        const existing = await prisma.team.findUnique({
            where: { id: ctx.teamId },
            select: { aiConfig: true }
        });
        const currentAiConfig = (existing?.aiConfig as Record<string, unknown> | null) || {};

        await prisma.team.update({
            where: { id: ctx.teamId },
            data: {
                aiConfig: {
                    ...currentAiConfig,
                    ...data
                }
            }
        });

        return NextResponse.json({ success: true });
    } catch (error: any) {
        console.error("Failed to save studio config:", error);
        return NextResponse.json({ error: "Failed to save configuration" }, { status: 500 });
    }
}

export async function GET(_req: NextRequest) {
    const ctx = await getCurrentContext();
    if (!ctx.teamId) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    try {
        const { prisma } = await import("@/lib/db");
        const team = await prisma.team.findUnique({
            where: { id: ctx.teamId },
            select: { aiConfig: true }
        });

        const aiConfig = team?.aiConfig as Record<string, unknown> | null | undefined;
        return NextResponse.json({ config: aiConfig ? pickStudioFields(aiConfig) : null });
    } catch (error: any) {
        console.error("Failed to load studio config:", error);
        return NextResponse.json({ error: "Failed to load configuration" }, { status: 500 });
    }
}
