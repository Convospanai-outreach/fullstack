import { APIError, handleAPIError, successResponse } from "@/lib/apiResponse";
import { checkTeamPermission, TeamRole } from "@/lib/permissions";
import { parseBody } from "@/lib/validation/parseBody";
import { saveSpend } from "@/modules/growth/adSpend";
import { getSpendReport } from "@/modules/growth/adSpendReport";
import { spendContext, spendInputSchema } from "@/modules/growth/adSpendRequest";
import { readSpend, SPEND_CHANNELS, SPEND_CURRENCIES } from "@/modules/growth/adSpendRules";
import { parseFunnelRange } from "@/modules/landing-agent/funnelReport";
import { z } from "zod";

// GET /analytics/ad-spend?from=&to= : spend, cost per lead and cost per meeting by channel. Same range rules as /analytics/channels.
export async function GET(req: Request) {
    try {
        const { userId, teamId } = await spendContext(TeamRole.VIEWER);
        const params = new URL(req.url).searchParams;
        const now = new Date();
        const range = parseFunnelRange({ from: params.get("from") ?? undefined, to: params.get("to") ?? undefined }, now);
        if (!range.ok) {
            const message = range.reason === "range_too_long" ? "The report covers at most 90 days" : "Choose a valid date range";
            throw new APIError(message, 400, "VALIDATION_ERROR");
        }
        const [report, canEdit] = await Promise.all([
            // Judged at the end of the range, not now: spend loaded again after Monday keeps the dates the channel table compares with.
            getSpendReport(teamId, { from: range.from, to: range.to }, range.to),
            checkTeamPermission(userId, teamId, TeamRole.MEMBER),
        ]);
        return successResponse({ ...report, canEdit, channels: SPEND_CHANNELS, currencies: SPEND_CURRENCIES });
    } catch (error) {
        return handleAPIError(error);
    }
}

// POST /analytics/ad-spend : one typed entry. If a different amount is saved for it, `replaces` has to name that amount.
export async function POST(req: Request) {
    try {
        const { userId, teamId } = await spendContext(TeamRole.MEMBER);
        const body = await parseBody(req, spendInputSchema.extend({ replaces: z.number().int().optional() }));
        if (!body.ok) return body.response;
        const { replaces, ...input } = body.data;
        const read = readSpend(input);
        if (!read.ok) throw new APIError(read.reason, 400, "VALIDATION_ERROR");

        const { lines, refused, saved } = await saveSpend(teamId, userId, [{ row: 1, spend: read.spend }], {
            entry: "MANUAL",
            approves: (plan) => plan.lines.every(({ outcome, previousAmount }) => outcome !== "replace" || previousAmount === replaces),
        });
        const line = lines[0];
        if (!line) throw new APIError(refused[0]!.reason, 409, "SPEND_CLASH");
        const { outcome, previousAmount } = line;
        if (!saved) {
            const error = "This spend is already saved with a different amount.";
            return successResponse({ error, code: "SPEND_EXISTS", previousAmount, amount: read.spend.amount }, 409);
        }
        return successResponse({ outcome, ...(previousAmount === undefined ? {} : { previousAmount }) });
    } catch (error) {
        return handleAPIError(error);
    }
}
