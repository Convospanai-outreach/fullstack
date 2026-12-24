import { handleAPIError, successResponse } from "@/lib/apiResponse";
import { TeamRole } from "@/lib/permissions";
import { parseBody } from "@/lib/validation/parseBody";
import { deleteSpend, editSpend } from "@/modules/growth/adSpend";
import { spendContext, spendInputSchema } from "@/modules/growth/adSpendRequest";

// Edit or delete one spend entry. Another team's entry answers 404.
export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const { teamId } = await spendContext(TeamRole.MEMBER);
        const body = await parseBody(req, spendInputSchema);
        if (!body.ok) return body.response;
        await editSpend(teamId, (await params).id, body.data);
        return successResponse({ saved: true });
    } catch (error) {
        return handleAPIError(error);
    }
}

export async function DELETE(_req: Request, { params }: { params: Promise<{ id: string }> }) {
    try {
        const { teamId } = await spendContext(TeamRole.MEMBER);
        await deleteSpend(teamId, (await params).id);
        return successResponse({ deleted: true });
    } catch (error) {
        return handleAPIError(error);
    }
}
