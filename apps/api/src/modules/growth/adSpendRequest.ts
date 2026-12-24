import { z } from "zod";
import { getCurrentContext } from "@/lib/auth";
import { APIError } from "@/lib/apiResponse";
import { authorizeRole, type TeamRole } from "@/lib/permissions";

/** One entry as the form sends it. The amount is text, "1,234.50", and is read by the same rules as a CSV cell. */
export const spendInputSchema = z.object({
    channel: z.string(),
    campaignName: z.string(),
    startDate: z.string(),
    endDate: z.string(),
    amount: z.string(),
    currency: z.string(),
});

/** The signed-in person and team, once their role is checked. */
export async function spendContext(role: TeamRole): Promise<{ userId: string; teamId: string }> {
    const { userId, teamId } = await getCurrentContext();
    if (!userId || !teamId) throw new APIError("Unauthorized", 401, "UNAUTHORIZED");
    await authorizeRole(userId, teamId, role);
    return { userId, teamId };
}
