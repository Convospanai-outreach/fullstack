import { getCurrentContext } from "@/lib/auth";
import { getTeamRole, TeamRole } from "@/lib/permissions";

/** True when the signed-in user is a view-only member of the workspace they are looking at. */
export async function isViewOnlyMember(): Promise<boolean> {
    try {
        const { userId, teamId } = await getCurrentContext();
        if (!userId || !teamId) return false;
        return (await getTeamRole(userId, teamId)) === TeamRole.VIEWER;
    } catch {
        return false; // the server refuses a viewer's writes anyway; never block a page on this
    }
}
