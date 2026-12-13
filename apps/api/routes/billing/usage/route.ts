import { NextRequest, NextResponse } from "next/server";
import { getCurrentContext } from "@/lib/auth";
import { billingService } from "@/modules/billing/service/billingService";
import { forbiddenUnlessRole, TeamRole } from "@/lib/permissions";
import { internalErrorMessage } from "@/lib/internalError";

export async function GET(_req: NextRequest) {
    try {
        const { userId, teamId } = await getCurrentContext();
        if (!userId || !teamId) {
            return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
        }

        // Require ADMIN+ for billing details
        const forbidden = await forbiddenUnlessRole(userId, teamId, TeamRole.ADMIN);
        if (forbidden) return forbidden;

        const [balance, history] = await Promise.all([
            billingService.getTeamCredits(teamId),
            billingService.getPaymentHistory(teamId)
        ]);

        return NextResponse.json({
            balance,
            history
        });
    } catch (error: any) {
        console.error("Error fetching usage stats:", error);
        return NextResponse.json({ error: internalErrorMessage(error) }, { status: 500 });
    }
}
