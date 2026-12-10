// ICP fit uses the rules both apps share (packages/db/icpFit.ts). The campaign routes have the ICP
// row and the lead rows in hand, so they score here instead of an apps/api round-trip per lead.
export {
    icpFitWrite,
    scoreLeadAgainstCriteria,
    storedIcpFit,
    priorityScore,
    valuePotential,
    readIcpProfile,
    leadFactsFrom,
    dealRole,
    leadFitView,
    FIT_DIMENSIONS,
    SIGNAL_KEYS,
    SIGNAL_LABELS,
    DEFAULT_CHALLENGE_SIGNALS,
    DEFAULT_TRIGGER_SIGNALS,
    DECISION_PROCESSES,
    DECISION_PROCESS_LABELS,
} from "../../../../packages/db/icpFit";
export type {
    IcpFit,
    IcpProfile,
    StoredIcpFit,
    FitDimension,
    FitStatus,
    SignalKey,
    DecisionProcess,
    DealRole,
    Range,
    LeadFitView,
} from "../../../../packages/db/icpFit";

import type { Prisma } from "@/lib/db";
import { icpFitWrite as write } from "../../../../packages/db/icpFit";

/** Lead data to save after scoring a lead against its campaign's ICP. */
export function icpFitUpdate(
    icpId: string,
    criteria: unknown,
    lead: { jobTitle?: string | null; location?: string | null; enrichedData?: unknown },
): { icpFitScore: number | null; enrichedData: Prisma.InputJsonObject } {
    const { icpFitScore, enrichedData } = write(icpId, criteria, lead);
    return { icpFitScore, enrichedData: enrichedData as Prisma.InputJsonObject };
}
