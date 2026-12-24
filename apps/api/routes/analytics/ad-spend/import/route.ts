import { z } from "zod";
import { APIError, handleAPIError, successResponse } from "@/lib/apiResponse";
import { TeamRole } from "@/lib/permissions";
import { parseBody } from "@/lib/validation/parseBody";
import { previewSpend, saveSpend } from "@/modules/growth/adSpend";
import { readSpendCsv } from "@/modules/growth/adSpendCsv";
import { spendContext } from "@/modules/growth/adSpendRequest";

const importSchema = z.object({ csv: z.string(), channel: z.string().optional(), currency: z.string().optional(), save: z.boolean().optional() });

// POST /analytics/ad-spend/import : checks a CSV, and with `save` saves the rows that pass. Saving reads and checks the
// file again, so nothing from the preview is trusted. `channel` and `currency` are for files that don't have them.
export async function POST(req: Request) {
    try {
        const { userId, teamId } = await spendContext(TeamRole.MEMBER);
        const body = await parseBody(req, importSchema);
        if (!body.ok) return body.response;
        const { csv, channel, currency, save = false } = body.data;

        const file = readSpendCsv(csv, { channel, currency });
        if (file.problem) throw new APIError(file.problem, 400, "VALIDATION_ERROR");
        if (file.needs.length > 0) return successResponse({ needs: file.needs, lines: [], refused: [], saved: false });
        const plan = save ? await saveSpend(teamId, userId, file.rows, { entry: "CSV", mayReplace: true }) : await previewSpend(teamId, file.rows);
        return successResponse({ needs: [], ...plan, saved: save });
    } catch (error) {
        return handleAPIError(error);
    }
}
