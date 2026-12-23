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
        expect(db.lead.findMany.mock.calls[1]![0]).toMatchObject({ where: { teamId: "team-1" }, cursor: { id: "l999" }, skip: 1 });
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

    it("fails the download when a later batch cannot be read, instead of ending a partial file", async () => {
        db.lead.findMany.mockResolvedValueOnce(leads(1000)).mockRejectedValueOnce(new Error("db exploded"));
        const response = await download("json");

        await expect(response.text()).rejects.toThrow("db exploded");
    });
});
