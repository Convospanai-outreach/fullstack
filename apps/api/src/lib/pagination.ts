// Query-string paging values arrive as arbitrary text. parseInt("abc") is NaN (Prisma rejects it with a
// 500), a negative `take` pages backwards, and a huge one reads the whole table, so every list route
// takes its limit and offset through these.
export function parseLimit(raw: string | null | undefined, fallback: number, max: number): number {
    const n = Number.parseInt(raw ?? "", 10);
    if (!Number.isFinite(n) || n < 1) return fallback;
    return Math.min(n, max);
}

export function parseOffset(raw: string | null | undefined): number {
    const n = Number.parseInt(raw ?? "", 10);
    return Number.isFinite(n) && n >= 0 ? n : 0;
}
