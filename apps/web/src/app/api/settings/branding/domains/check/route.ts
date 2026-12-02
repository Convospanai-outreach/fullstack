import { NextRequest, NextResponse } from "next/server";
import { getCurrentContext } from "@/lib/auth";
import { getCnameTarget } from "@/modules/branding/cloudflareCustomHostnameService";
import { checkDomainDns } from "@/modules/branding/domainDnsCheck";

export const dynamic = "force-dynamic";

// Is one of the team's connected domains pointing at our landing-pages host yet? Only a domain the
// team has connected is looked up, never a hostname taken straight from the request.
export async function GET(req: NextRequest) {
    try {
        const { teamId } = await getCurrentContext();
        if (!teamId) return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });

        const id = new URL(req.url).searchParams.get("id");
        if (!id) return NextResponse.json({ ok: false, error: "Missing domain id" }, { status: 400 });

        const { prisma } = await import("@/lib/db");
        const record = await prisma.customDomain.findFirst({ where: { id, teamId }, select: { domain: true, status: true } });
        if (!record) return NextResponse.json({ ok: false, error: "Domain not found" }, { status: 404 });

        const { promises: dns } = await import("node:dns");
        const target = getCnameTarget();
        const result = await checkDomainDns(record.domain, target, dns);
        return NextResponse.json({ ok: true, status: record.status, target, ...result });
    } catch (error) {
        console.error("[settings:branding:domains:check]", error);
        return NextResponse.json({ ok: false, error: "Unable to check DNS right now." }, { status: 500 });
    }
}
