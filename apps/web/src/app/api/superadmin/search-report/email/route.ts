import { createHash, timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { getSuperAdminActor } from "@/lib/superadmin/actor";
import { buildSearchReport } from "@/lib/superadmin/searchReport";
import { renderSearchReportEmail } from "@/lib/superadmin/searchReportEmail";

const digest = (value: string) => createHash("sha256").update(value).digest();

// The monthly scheduler authenticates with SEARCH_REPORT_CRON_SECRET; a signed-in superadmin can also send it by hand.
function cronAuthorized(req: Request): boolean {
    const secret = process.env["SEARCH_REPORT_CRON_SECRET"];
    const header = req.headers.get("authorization") ?? "";
    if (!secret || !header.startsWith("Bearer ")) return false;
    return timingSafeEqual(digest(header.slice("Bearer ".length)), digest(secret));
}

// Emails last month's search report to every account that has a superadmin login.
export async function POST(req: Request) {
    if (!cronAuthorized(req) && !(await getSuperAdminActor())) {
        return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
    }

    const report = await buildSearchReport();
    if (!report.connected) return NextResponse.json({ sent: 0, reason: report.reason }, { status: 409 });

    const apiKey = process.env["RESEND_API_KEY"];
    if (!apiKey) return NextResponse.json({ sent: 0, reason: "RESEND_API_KEY is not set" }, { status: 503 });

    const { prisma } = await import("@/lib/db");
    const recipients = await prisma.user.findMany({ where: { superAdminCredential: { isNot: null } }, select: { email: true } });
    if (recipients.length === 0) return NextResponse.json({ sent: 0, reason: "No superadmin accounts" }, { status: 409 });

    const panelUrl = `${(process.env["NEXTAUTH_URL"] || "https://app.craftmyfunnel.live").replace(/\/$/, "")}/superadmin`;
    const email = renderSearchReportEmail(report, panelUrl);
    const { Resend } = await import("resend");
    const resend = new Resend(apiKey);

    let sent = 0;
    for (const { email: to } of recipients) {
        const response = await resend.emails
            .send({ from: "CraftMyFunnel <contact.us@craftmyfunnel.live>", to, subject: email.subject, html: email.html, text: email.text })
            .catch((error: unknown) => ({ error }));
        if (response?.error) console.error("[SearchReport] Monthly email failed for one recipient");
        else sent++;
    }
    return NextResponse.json({ sent, month: report.month.label }, { status: sent ? 200 : 502 });
}
