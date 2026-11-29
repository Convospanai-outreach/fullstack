import { NextRequest, NextResponse } from "next/server";
import { getCurrentContext } from "@/lib/auth";
import { emailService } from "@/modules/email-campaigner";
import { prisma } from "@/lib/db";
import { checkTeamPermission, TeamRole } from "@/lib/permissions";
import { internalErrorMessage } from "@/lib/internalError";

export async function POST(req: NextRequest) {
    try {
        const ctx = await getCurrentContext();
        if (!ctx.teamId || !ctx.userId) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }
        // This sends mail to any address from the team's sender, so a read-only VIEWER must not be able to.
        if (!(await checkTeamPermission(ctx.userId, ctx.teamId, TeamRole.MEMBER))) {
            return NextResponse.json({ error: "Insufficient permissions" }, { status: 403 });
        }

        const body = await req.json();
        const { to, subject, html, leadId, campaignId, fromName, fromEmail } = body;

        if (!to || !subject || !html) {
            return NextResponse.json({ error: "Missing to, subject, or html" }, { status: 400 });
        }
        if (typeof subject !== "string" || subject.trim().length > 160) {
            return NextResponse.json({ error: "Subject exceeds 160 characters" }, { status: 400 });
        }
        if (typeof html !== "string" || html.length > 25000) {
            return NextResponse.json({ error: "Email body exceeds allowed length" }, { status: 400 });
        }

        const campaign = campaignId
            ? await prisma.campaign.findFirst({
                where: { id: campaignId, teamId: ctx.teamId },
                select: { ownerId: true },
            })
            : null;

        const result = await emailService.sendEmail(
            to,
            subject,
            html,
            {
                teamId: ctx.teamId,
                userId: campaign?.ownerId || ctx.userId,
                leadId,
                campaignId,
                fromName,
                fromEmail
            }
        );

        if (result.success) {
            return NextResponse.json({ success: true, messageId: result.providerId });
        } else if (result.error === "POSTAL_ADDRESS_NOT_SET") {
            // Not sent; the sender is told why so they can add the address and send again.
            return NextResponse.json({ success: false, error: result.error, message: "Add your business postal address in Settings > General, then send again." }, { status: 409 });
        } else {
            return NextResponse.json({ success: false, error: result.error }, { status: 500 });
        }
    } catch (err: any) {
        console.error("[Email Send API] Error:", err);
        return NextResponse.json({ error: internalErrorMessage(err) }, { status: 500 });
    }
}
