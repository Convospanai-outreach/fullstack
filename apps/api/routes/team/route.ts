import { NextResponse } from "next/server";
import { getCurrentContext } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { internalErrorMessage } from "@/lib/internalError";

// Only what a member list needs, not the team's settings.
const TEAM_SELECT = { id: true, name: true, members: true } as const;

export async function GET() {
    try {
        const { userId } = await getCurrentContext();
        if (!userId) {
            return new NextResponse("Unauthorized", { status: 401 });
        }

        const user = await prisma.user.findUnique({ where: { id: userId } });
        if (!user) return new NextResponse("User not found", { status: 404 });

        // Find existing membership
        let teamMember = await prisma.teamMember.findFirst({
            where: { userId: user.id },
            include: { team: { select: TEAM_SELECT } }
        });

        if (!teamMember) {
            // Create default team
            const team = await prisma.team.create({
                data: {
                    name: `${user.name || "My"}'s Workspace`,
                    members: {
                        create: {
                            userId: user.id,
                            email: user.email,
                            role: "owner",
                            status: "active"
                        }
                    }
                },
                select: TEAM_SELECT
            });
            return NextResponse.json(team);
        }

        return NextResponse.json(teamMember.team);
    } catch (error: any) {
        return NextResponse.json({ error: internalErrorMessage(error) }, { status: 500 });
    }
}


