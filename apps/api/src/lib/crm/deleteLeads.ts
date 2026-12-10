import { prisma } from "@/lib/db";
import { APIError } from "@/lib/apiResponse";
import { isDoNotContactStatus } from "@/lib/leadOptOut";
import { deleteLeadsWithRecords } from "../../../../../packages/db/leadDeletion";

export class LeadDeleteBlockedError extends APIError {
    constructor(ids: string[]) {
        super(
            `Not deleted: ${ids.length} lead(s) opted out and have no email address to keep on the suppression list (${ids.join(", ")}).`,
            409,
            "OPTED_OUT_WITHOUT_EMAIL",
        );
    }
}

// `count` is the leads removed. All or nothing: one blocked lead stops the whole request.
export async function deleteLeads(teamId: string, ids: string[]) {
    const { count, blocked } = await deleteLeadsWithRecords(prisma, teamId, ids, isDoNotContactStatus);
    if (blocked.length > 0) throw new LeadDeleteBlockedError(blocked);
    return { count };
}
