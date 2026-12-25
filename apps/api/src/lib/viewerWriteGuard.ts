import { getCurrentContextFromRequest } from "@/lib/auth";
import { getTeamRole, TeamRole } from "@/lib/permissions";
import { logAuthzDenied } from "@/lib/authzDenied";

const WRITE_METHODS = new Set(["POST", "PUT", "PATCH", "DELETE"]);

// What a view-only member may still POST/PUT/PATCH/DELETE: their own account and notifications, and
// help. Everything else that changes anything is closed to them by default, so a new route is safe
// before anyone remembers to guard it.
const VIEWER_WRITE_ALLOWED_PREFIXES = ["/auth", "/errors", "/health", "/support/contact", "/user/profile", "/notifications", "/assistant/answer"];
// Exact paths only: /settings/notifications/slack is a team setting.
const VIEWER_WRITE_ALLOWED_EXACT = ["/settings/notifications"];

export function viewerMayWrite(method: string, path: string): boolean {
    if (!WRITE_METHODS.has(method.toUpperCase())) return true;
    if (VIEWER_WRITE_ALLOWED_EXACT.includes(path)) return true;
    return VIEWER_WRITE_ALLOWED_PREFIXES.some((prefix) => path === prefix || path.startsWith(prefix + "/"));
}

/**
 * True when this signed-in request must be refused because its caller is a view-only member of the
 * workspace it acts on. Fails open on anything else (no membership, no team chosen yet): those are the
 * handler's own checks to make.
 */
export async function isViewerWriteBlocked(req: Request, method: string, path: string): Promise<boolean> {
    if (viewerMayWrite(method, path)) return false;
    let userId: string | null;
    let teamId: string | null;
    try {
        ({ userId, teamId } = await getCurrentContextFromRequest(req));
    } catch {
        return false;
    }
    if (!userId || !teamId) return false;
    if ((await getTeamRole(userId, teamId)) !== TeamRole.VIEWER) return false;
    logAuthzDenied(userId, teamId, `viewer:${method} ${path}`);
    return true;
}
