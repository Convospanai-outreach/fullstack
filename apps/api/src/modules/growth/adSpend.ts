// Saves, edits, deletes and lists a team's ad spend. Every query is limited to the team.
import { APIError } from "@/lib/apiResponse";
import { prisma } from "@/lib/db";
import type { SpendRow } from "./adSpendCsv";
import { clashText, describeSpend, planSpend, type SavedSpend, type SpendPlan } from "./adSpendPlan";
import { clashes, readSpend, spendKey, type Spend, type SpendInput } from "./adSpendRules";
import type { ChannelKey } from "./channels";

const PAGE = 50;
const NOT_FOUND = "This spend entry was not found. It may have been deleted.";

// Prisma reads and writes a date column as midnight UTC.
const toDate = (date: string) => new Date(`${date}T00:00:00Z`);
const toText = (date: Date) => date.toISOString().slice(0, 10);

type Client = Pick<typeof prisma, "adSpend">;
type Transaction = Pick<typeof prisma, "adSpend" | "$executeRaw">;

/** Saved entries that touch any of the dates from `first` to `last`. */
export async function savedSpend(client: Client, teamId: string, first: string, last: string): Promise<SavedSpend[]> {
    const rows = await client.adSpend.findMany({
        where: { teamId, startDate: { lte: toDate(last) }, endDate: { gte: toDate(first) } },
        select: { id: true, channel: true, campaignName: true, startDate: true, endDate: true, amount: true, currency: true },
    });
    return rows.map((row) => ({ ...row, channel: row.channel as ChannelKey, startDate: toText(row.startDate), endDate: toText(row.endDate) }));
}

async function planAgainstSaved(client: Client, teamId: string, rows: SpendRow[]): Promise<SpendPlan> {
    const dates = rows.flatMap((row) => ("spend" in row ? [row.spend] : []));
    if (dates.length === 0) return planSpend(rows, []);
    const first = dates.reduce((min, { startDate }) => (startDate < min ? startDate : min), dates[0]!.startDate);
    const last = dates.reduce((max, { endDate }) => (endDate > max ? endDate : max), dates[0]!.endDate);
    return planSpend(rows, await savedSpend(client, teamId, first, last));
}

// One change at a time per team. No unique rule can catch an overlap, so a save has to see what the change before it wrote.
function inTurn<T>(teamId: string, work: (tx: Transaction) => Promise<T>): Promise<T> {
    return prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(7404, hashtext(${teamId}))`;
        return work(tx);
    }, { timeout: 12_000 }); // the web app gives up after 15 seconds
}

export function previewSpend(teamId: string, rows: SpendRow[]): Promise<SpendPlan> {
    return planAgainstSaved(prisma, teamId, rows);
}

/** Checks everything again and saves what passes, if the caller approves that plan. If not, nothing is saved and the caller shows it. */
export async function saveSpend(
    teamId: string,
    userId: string,
    rows: SpendRow[],
    { entry, approves }: { entry: "MANUAL" | "CSV"; approves: (plan: SpendPlan) => boolean },
): Promise<SpendPlan & { saved: boolean }> {
    if (rows.every((row) => "reason" in row)) return { ...planSpend(rows, []), saved: true };
    return inTurn(teamId, async (tx) => {
        const plan = await planAgainstSaved(tx, teamId, rows);
        if (!approves(plan)) return { ...plan, saved: false };
        const added = plan.lines.filter(({ outcome }) => outcome === "add");
        if (added.length > 0) {
            await tx.adSpend.createMany({
                data: added.map(({ spend }) => ({ ...spend, startDate: toDate(spend.startDate), endDate: toDate(spend.endDate), teamId, entry, createdById: userId })),
            });
        }
        const replaced = plan.lines.filter(({ outcome }) => outcome === "replace");
        if (replaced.length > 0) {
            const ids = replaced.map(({ savedId }) => savedId!);
            const amounts = replaced.map(({ spend }) => spend.amount);
            await tx.$executeRaw`UPDATE "AdSpend" a SET amount = v.amount, entry = ${entry}, "updatedAt" = ${new Date()}
                FROM unnest(${ids}::text[], ${amounts}::int[]) AS v(id, amount) WHERE a.id = v.id AND a."teamId" = ${teamId}`;
        }
        return { ...plan, saved: true };
    });
}

export async function editSpend(teamId: string, id: string, input: SpendInput): Promise<void> {
    const read = readSpend(input);
    if (!read.ok) throw new APIError(read.reason, 400, "VALIDATION_ERROR");
    const { spend } = read;
    await inTurn(teamId, async (tx) => {
        if (!(await tx.adSpend.findFirst({ where: { id, teamId }, select: { id: true } }))) throw new APIError(NOT_FOUND, 404, "NOT_FOUND");
        const others = (await savedSpend(tx, teamId, spend.startDate, spend.endDate)).filter((entry) => entry.id !== id);
        const same = others.find((entry) => spendKey(entry) === spendKey(spend));
        if (same) throw new APIError(`There is already spend for these dates: ${describeSpend(same)}. Edit that entry instead.`, 409, "SPEND_CLASH");
        const clash = others.find((entry) => clashes(entry, spend));
        if (clash) throw new APIError(clashText(clash), 409, "SPEND_CLASH");
        await tx.adSpend.updateMany({ where: { id, teamId }, data: { ...spend, startDate: toDate(spend.startDate), endDate: toDate(spend.endDate) } });
    });
}

export async function deleteSpend(teamId: string, id: string): Promise<void> {
    const { count } = await inTurn(teamId, (tx) => tx.adSpend.deleteMany({ where: { id, teamId } }));
    if (count === 0) throw new APIError(NOT_FOUND, 404, "NOT_FOUND");
}

/** Every entry the team has, newest dates first, a page at a time. */
export async function listSpend(teamId: string, skip: number): Promise<{ entries: Array<Spend & { id: string; entry: string }>; total: number }> {
    const [rows, total] = await Promise.all([
        prisma.adSpend.findMany({
            where: { teamId },
            orderBy: [{ startDate: "desc" }, { channel: "asc" }, { campaignName: "asc" }, { id: "asc" }],
            skip,
            take: PAGE,
            select: { id: true, channel: true, campaignName: true, startDate: true, endDate: true, amount: true, currency: true, entry: true },
        }),
        prisma.adSpend.count({ where: { teamId } }),
    ]);
    return { entries: rows.map((row) => ({ ...row, channel: row.channel as ChannelKey, startDate: toText(row.startDate), endDate: toText(row.endDate) })), total };
}
