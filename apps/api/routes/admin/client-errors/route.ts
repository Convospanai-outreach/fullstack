import { NextRequest, NextResponse } from "next/server";
import { UserRole } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getAdminUser } from "@/lib/admin";
import { parseLimit } from "@/lib/pagination";

export async function GET(req: NextRequest) {
    // Cross-tenant client error payloads (ClientError has no teamId, so it
    // cannot be team-scoped) - SYSTEM_ADMIN only (S-05).
    const admin = await getAdminUser(UserRole.SYSTEM_ADMIN);
    if (!admin) {
        return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const params = req.nextUrl.searchParams;
    const limit = parseLimit(params.get("limit"), 50, 200);
    const url = params.get("url");
    const userId = params.get("userId");
    const fromDate = params.get("fromDate");
    const toDate = params.get("toDate");

    try {
        const where: any = {};

        if (url) where.url = { contains: url };
        if (userId) where.userId = userId;
        if (fromDate) where.createdAt = { ...where.createdAt, gte: new Date(fromDate) };
        if (toDate) where.createdAt = { ...where.createdAt, lte: new Date(toDate) };

        const errors = await prisma.clientError.findMany({
            where,
            orderBy: { createdAt: 'desc' },
            take: limit
        });

        return NextResponse.json({
            success: true,
            count: errors.length,
            errors
        });

    } catch (error: any) {
        console.error("[ClientErrors] Query failed:", error);
        return NextResponse.json({ error: "Internal server error" }, { status: 500 });
    }
}
