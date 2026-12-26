import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getCurrentContext } from "@/lib/auth";
import { checkTeamPermission, TeamRole } from "@/lib/permissions";

export async function GET(_req: NextRequest) {
    try {
        const { userId, teamId } = await getCurrentContext();
        if (!userId || !teamId) return new NextResponse("Unauthorized", { status: 401 });
        if (!await checkTeamPermission(userId, teamId, TeamRole.ADMIN)) {
            return new NextResponse("Forbidden", { status: 403 });
        }

        const memories = await prisma.agentMemory.findMany({
            where: { teamId },
            orderBy: { createdAt: "asc" },
        });

        return NextResponse.json(memories);
    } catch (error) {
        return new NextResponse("Internal Server Error", { status: 500 });
    }
}

export async function POST(req: NextRequest) {
    try {
        const { userId, teamId } = await getCurrentContext();
        if (!userId || !teamId) return new NextResponse("Unauthorized", { status: 401 });
        if (!await checkTeamPermission(userId, teamId, TeamRole.ADMIN)) {
            return new NextResponse("Forbidden", { status: 403 });
        }

        const body = await req.json();
        const { key, value } = body;

        if (typeof key !== "string" || !key || typeof value !== "string") {
            return new NextResponse("Key and Value are required", { status: 400 });
        }

        // An emptied field means the setting no longer applies.
        if (!value.trim()) {
            await prisma.agentMemory.deleteMany({ where: { teamId, key } });
            return NextResponse.json({ key, value: "" });
        }

        // Upsert logic for common settings
        const existing = await prisma.agentMemory.findFirst({
            where: { teamId, key },
            orderBy: { createdAt: "desc" }
        });

        if (existing) {
            const memory = await prisma.agentMemory.update({
                where: { id: existing.id },
                data: { value }
            });
            return NextResponse.json(memory);
        } else {
            const memory = await prisma.agentMemory.create({
                data: { teamId, key, value }
            });
            return NextResponse.json(memory);
        }
    } catch (error) {
        return new NextResponse("Internal Server Error", { status: 500 });
    }
}
