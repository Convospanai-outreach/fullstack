import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ lead: { findMany: vi.fn() }, campaign: { findMany: vi.fn() } }));
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({ getCurrentContext: vi.fn().mockResolvedValue({ userId: "user-1", teamId: "team-1" }) }));

import { GET } from "./route";

const download = (format: string) => GET(new Request(`http://localhost/data-export/download?type=leads&format=${format}`));
const lead = (i: number) => ({
    id: `l${i}`,
    fullName: "Jane",
    email: "j@a.com",
    company: "Acme, Inc",
    jobTitle: "=1+1",
    status: "NEW",
    intentScore: null,
    createdAt: new Date("2026-01-01T00:00:00.000Z"),
});
const leads = (n: number) => Array.from({ length: n }, (_, i) => lead(i));
// A full first batch, then the rest.
const twoBatches = () => db.lead.findMany.mockResolvedValueOnce(leads(1000)).mockResolvedValueOnce([lead(1000)]);

describe("GET /data-export/download?type=leads", () => {
    beforeEach(() => {
        db.lead.findMany.mockReset();
    });

    it.each(["json", "csv"])("streams %s in team-scoped batches", async (format) => {
        twoBatches();
        const response = await download(format);
        await response.text();

        expect(response.headers.get("x-stream-body")).toBe("1");
        expect(db.lead.findMany).toHaveBeenCalledTimes(2);
        expect(db.lead.findMany.mock.calls[0]![0]).toMatchObject({ where: { teamId: "team-1" }, take: 1000 });
        expect(db.lead.findMany.mock.calls[1]![0]).toMatchObject({ where: { teamId: "team-1" }, take: 1000 });
    });

    it("writes one valid JSON array across batches", async () => {
        twoBatches();
        const response = await download("json");

        expect(response.headers.get("content-type")).toContain("application/json");
        const rows = JSON.parse(await response.text());
        expect(rows).toHaveLength(1001);
        expect(rows[1000]).toMatchObject({ id: "l1000", company: "Acme, Inc" });
    });

    it("writes one CSV header, the same columns and escaping as before", async () => {
        twoBatches();
        const lines = (await (await download("csv")).text()).split("\n");

        expect(lines).toHaveLength(1002);
        expect(lines[0]).toBe("id,fullName,email,company,jobTitle,status,intentScore,createdAt");
        expect(lines[1001]).toBe(`l1000,Jane,j@a.com,"Acme, Inc",'=1+1,NEW,,${new Date("2026-01-01T00:00:00.000Z")}`);
    });

    it.each([["json", "[]"], ["csv", ""]])("gives an empty %s file when there are no leads", async (format, body) => {
        db.lead.findMany.mockResolvedValue([]);
        expect(await (await download(format)).text()).toBe(body);
    });

    it("keeps the older leads when the last lead of a batch is deleted before the next one is read", async () => {
        // Newest first. Every two leads share a createdAt, and one such pair is split by the batch boundary.
        let rows = Array.from({ length: 1501 }, (_, i) => ({
            ...lead(0),
            id: String(9999 - i),
            createdAt: new Date(Date.UTC(2026, 0, 1) - Math.floor((i + 1) / 2) * 1000),
        }));
        const matches = (row: any, where: any): boolean => Object.entries(where).every(([key, want]: [string, any]) => {
            if (key === "teamId") return true;
            if (key === "OR") return want.some((part: any) => matches(row, part));
            return want?.lt !== undefined ? row[key] < want.lt : +row[key] === +want;
        });
        db.lead.findMany.mockImplementation(async ({ where, cursor, skip = 0, take }: any) => {
            let found = rows.filter((row) => matches(row, where));
            if (cursor) {
                // As Prisma does: a cursor row that no longer exists gives no rows at all.
                const at = found.findIndex((row) => row.id === cursor.id);
                found = at === -1 ? [] : found.slice(at);
            }
            const batch = found.slice(skip, skip + take);
            if (batch.length === take) rows = rows.filter((row) => row.id !== batch[take - 1]!.id);
            return batch;
        });

        const exported = JSON.parse(await (await download("json")).text()).map((row: any) => row.id);
        expect(exported).toEqual(Array.from({ length: 1501 }, (_, i) => String(9999 - i)));
    });

    it("fails the download when a later batch cannot be read, instead of ending a partial file", async () => {
        db.lead.findMany.mockResolvedValueOnce(leads(1000)).mockRejectedValueOnce(new Error("db exploded"));
        const response = await download("json");

        await expect(response.text()).rejects.toThrow("db exploded");
    });
});
