import { NextResponse } from "next/server";
import { getCurrentContext } from "@/lib/auth";
import { billingService } from "@/modules/billing/service/billingService";
import { internalErrorMessage } from "@/lib/internalError";

// The team's plan name for the sidebar, open to every team member. /billing/subscription is admin-only
// because it also returns renewal dates and credits; this returns only the name and whether it is active.
export async function GET(_req: Request) {
    const { userId, teamId } = await getCurrentContext();
    if (!userId || !teamId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

    try {
        const status = await billingService.getSubscriptionStatus(teamId);
        return NextResponse.json({ plan: status.active ? status.plan : "free", active: status.active });
    } catch (error: any) {
        return NextResponse.json({ error: internalErrorMessage(error) }, { status: 500 });
    }
}
