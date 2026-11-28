import { NextResponse } from "next/server";
import { getSuperAdminActor } from "@/lib/superadmin/actor";
import { buildSearchReport, type SearchReport } from "@/lib/superadmin/searchReport";

// Monthly search report for the superadmin panel. The figures cover a closed month, so one copy
// per server process is kept for an hour to stay well inside Google's API quotas.
const CACHE_MS = 60 * 60 * 1000;
let cached: { at: number; report: SearchReport } | null = null;

export async function GET(req: Request) {
    const actor = await getSuperAdminActor();
    if (!actor) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });

    const refresh = new URL(req.url).searchParams.get("refresh") === "1";
    if (!refresh && cached && Date.now() - cached.at < CACHE_MS) return NextResponse.json(cached.report);

    const report = await buildSearchReport();
    if (report.connected) cached = { at: Date.now(), report };
    return NextResponse.json(report);
}
