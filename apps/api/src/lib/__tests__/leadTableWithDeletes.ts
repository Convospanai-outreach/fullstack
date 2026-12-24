type Row = Record<string, any>;

const compare: Record<string, (value: any, want: any) => boolean> = {
    lt: (value, want) => value < want,
    gt: (value, want) => value > want,
    lte: (value, want) => value <= want,
    gte: (value, want) => value >= want,
    in: (value, want) => want.includes(value),
};

const matches = (row: Row, where: Row): boolean =>
    Object.entries(where).every(([field, want]) => {
        if (field === "OR") return want.some((part: Row) => matches(row, part));
        if (want instanceof Date) return +row[field] === +want;
        if (typeof want !== "object") return row[field] === want;
        return Object.entries(want).every(([operator, limit]) => compare[operator]!(row[field], limit));
    });

/**
 * A stand-in for `prisma.lead.findMany` in which someone deletes the last lead of every full batch
 * right after it is read. As in Prisma, a cursor that points at a deleted lead gives no rows.
 */
export function leadTableWithDeletes(leads: Row[]) {
    let rows = leads;
    return async ({ where, orderBy, cursor, skip = 0, take }: any) => {
        let found = rows.filter((row) => matches(row, where)).sort((a, b) => {
            for (const order of orderBy) {
                const [field, direction] = Object.entries(order)[0]!;
                if (+a[field] !== +b[field]) return (a[field] < b[field] ? -1 : 1) * (direction === "asc" ? 1 : -1);
            }
            return 0;
        });
        if (cursor) {
            const at = found.findIndex((row) => row["id"] === cursor.id);
            found = at === -1 ? [] : found.slice(at);
        }
        const batch = found.slice(skip, skip + take);
        if (batch.length === take) rows = rows.filter((row) => row !== batch[take - 1]);
        return batch;
    };
}

/**
 * 1,502 leads, oldest first and in id order. Every two share a createdAt, and the first batch of 1,000
 * ends in the middle of such a pair whether they are read oldest or newest first.
 */
export const pairedLeads = (over: Row) =>
    Array.from({ length: 1502 }, (_, i) => ({
        ...over,
        id: String(1000 + i),
        createdAt: new Date(Date.UTC(2026, 10, 2) + Math.floor((i + 1) / 2) * 1000),
    }));
