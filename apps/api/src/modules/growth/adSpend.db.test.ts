/**
 * Saving ad spend against a real Postgres: the date column, the unique rule, the lock and the team limits. Same guard as
 * channelReport.db.test.ts: it writes rows, so it runs only against a throwaway loopback database (CI's API job).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { readSpendCsv } from "./adSpendCsv";
import { planId, type SpendPlan } from "./adSpendPlan";
import type { Spend } from "./adSpendRules";

const DISPOSABLE = ["/craftmyfunnel_api_ci", "/cmf_mcp_review"];
const target = (() => { try { return new URL(process.env["DATABASE_URL"] ?? ""); } catch { return null; } })();
const disposable = !!target && ["localhost", "127.0.0.1"].includes(target.hostname) && DISPOSABLE.includes(target.pathname);

const HEAD = "channel,campaign,start date,end date,amount,currency";
const FILE = `${HEAD}
meta_ads,Diwali,2026-12-01,2026-12-31,"31,000.00",INR
meta_ads,Diwali,2026-12-01,2026-12-31,500,INR
meta_ads,New year,2026-12-20,2027-01-05,120.50,USD
linkedin,,2026-12-01,2026-12-07,99.99,INR`;
const spend = (over: Partial<Spend> = {}): Spend =>
    ({ channel: "meta_ads", campaignName: "Diwali", startDate: "2026-12-01", endDate: "2026-12-31", amount: 500, currency: "INR", ...over });
const input = (over: Record<string, string> = {}) =>
    ({ channel: "meta_ads", campaignName: "Diwali", startDate: "2026-12-01", endDate: "2026-12-31", amount: "5", currency: "INR", ...over });

describe.skipIf(!disposable)("ad spend with a real database", () => {
    let prisma: typeof import("@/lib/db")["prisma"];
    let service: typeof import("./adSpend");
    const teamA = `spend-a-${randomUUID()}`;
    const teamB = `spend-b-${randomUUID()}`;
    const CSV = { entry: "CSV", approves: () => true } as const;

    const save = (rows: Spend[], teamId = teamA) => service.saveSpend(teamId, "user-1", rows.map((spend, i) => ({ row: i + 2, spend })), CSV);
    const importFile = (csv: string, teamId = teamA) => service.saveSpend(teamId, "user-1", readSpendCsv(csv, {}).rows, CSV);
    const stored = async (teamId = teamA) => (await service.listSpend(teamId, 0)).entries;
    const outcomes = (plan: Awaited<ReturnType<typeof save>>) => [plan.lines.map(({ outcome }) => outcome), plan.refused.map(({ row }) => row)];

    beforeAll(async () => {
        ({ prisma } = await import("@/lib/db"));
        service = await import("./adSpend");
        await prisma.team.createMany({ data: [teamA, teamB].map((id) => ({ id, name: "Ad spend test" })) });
    });
    beforeEach(async () => { await prisma.adSpend.deleteMany({ where: { teamId: { in: [teamA, teamB] } } }); });
    afterAll(async () => {
        if (!prisma) return;
        await prisma.adSpend.deleteMany({ where: { teamId: { in: [teamA, teamB] } } });
        await prisma.team.deleteMany({ where: { id: { in: [teamA, teamB] } } });
    });

    it("gives the same rows and totals when the same file is imported twice", async () => {
        expect(outcomes(await importFile(FILE))).toEqual([["add", "add", "add"], []]);
        const first = await prisma.adSpend.findMany({ where: { teamId: teamA }, orderBy: { id: "asc" } });
        expect(first.reduce((sum, { amount }) => sum + amount, 0)).toBe(3_150_000 + 12_050 + 9_999);
        expect(first.every(({ entry, createdById }) => entry === "CSV" && createdById === "user-1")).toBe(true);
        expect(outcomes(await importFile(FILE))).toEqual([["unchanged", "unchanged", "unchanged"], []]);
        // Unchanged means the row was not written at all, updatedAt included.
        expect(await prisma.adSpend.findMany({ where: { teamId: teamA }, orderBy: { id: "asc" } })).toEqual(first);
    });

    it("keeps the India dates it was given", async () => {
        await save([spend({ startDate: "2026-12-31", endDate: "2027-01-01" })]);
        expect(await stored()).toMatchObject([{ startDate: "2026-12-31", endDate: "2027-01-01", amount: 500 }]);
    });

    it("replaces a changed amount, in one row, and says what it was", async () => {
        await save([spend(), spend({ campaignName: "Other", amount: 900 })]);
        const plan = await save([spend({ campaignName: " DIWALI", amount: 700 }), spend({ campaignName: "Other", amount: 1_000 })]);
        expect(plan.lines.map(({ outcome, previousAmount }) => [outcome, previousAmount])).toEqual([["replace", 500], ["replace", 900]]);
        expect((await stored()).map(({ campaignName, amount }) => [campaignName, amount])).toEqual([["Diwali", 700], ["Other", 1_000]]);
    });

    it("leaves a changed amount alone until the person agrees", async () => {
        await save([spend()]);
        const plan = await service.saveSpend(teamA, "user-1", [{ row: 1, spend: spend({ amount: 700 }) }], { entry: "MANUAL", approves: () => false });
        expect(plan.saved).toBe(false);
        expect(plan.lines).toMatchObject([{ outcome: "replace", previousAmount: 500 }]);
        expect(await stored()).toMatchObject([{ amount: 500 }]);
    });

    it("saves a file only when it would still do what its preview showed", async () => {
        const rows = [spend({ amount: 700 }), spend({ campaignName: "Other" })].map((spend, i) => ({ row: i + 2, spend }));
        const seen = planId(await service.previewSpend(teamA, rows));
        const asSeen = { entry: "CSV", approves: (plan: SpendPlan) => planId(plan) === seen } as const;
        await save([spend({ amount: 900 })]); // someone else saves the first campaign
        expect(await service.saveSpend(teamA, "user-1", rows, asSeen)).toMatchObject({ saved: false, lines: [{ outcome: "replace", previousAmount: 900 }, { outcome: "add" }] });
        expect(await stored()).toMatchObject([{ amount: 900 }]);
        await prisma.adSpend.deleteMany({ where: { teamId: teamA } });
        await save([spend({ channel: "linkedin", amount: 900 })]); // spend this file does not touch changes nothing for it
        expect((await service.saveSpend(teamA, "user-1", rows, asSeen)).saved).toBe(true);
        expect(await stored()).toHaveLength(3);
    });

    it("saves the good rows and refuses the ones that would count twice", async () => {
        await save([spend()]);
        const plan = await save([
            spend({ startDate: "2026-12-31", endDate: "2027-01-31" }),
            spend({ campaignName: "" }),
            spend({ campaignName: "Other" }),
            spend({ startDate: "2027-01-01", endDate: "2027-01-31" }),
            spend({ campaignName: "", currency: "USD" }),
        ]);
        expect(outcomes(plan)).toEqual([["add", "add", "add"], [2, 3]]);
        expect(await stored()).toHaveLength(4);
    });

    it("lets one of two saves through when they arrive together", async () => {
        // On CI's Postgres these really run side by side; the lock is what makes the second one see the first.
        for (let i = 0; i < 5; i++) {
            await prisma.adSpend.deleteMany({ where: { teamId: teamA } });
            const plans = await Promise.all([save([spend()]), save([spend({ campaignName: "" })]), save([spend({ startDate: "2026-12-15" })])]);
            expect(plans.flatMap(({ lines }) => lines)).toHaveLength(1);
            expect(await stored()).toHaveLength(1);
        }
        // Whichever save won the last round is still there, and the one for the whole channel stands in the way of these two.
        await prisma.adSpend.deleteMany({ where: { teamId: teamA } });
        const twice = await Promise.all([save([spend({ campaignName: "Same" })]), save([spend({ campaignName: "SAME" })])]);
        expect(twice.flatMap(({ lines }) => lines.map(({ outcome }) => outcome)).sort()).toEqual(["add", "unchanged"].sort());
    });

    it("edits an entry, and refuses an edit that would count money twice", async () => {
        await save([spend(), spend({ campaignName: "Other" })]);
        const { id } = (await stored()).find(({ campaignName }) => campaignName === "Diwali")!;
        // Its own old dates do not stand in its way.
        await service.editSpend(teamA, id, input({ endDate: "2026-12-15", amount: "7.25" }));
        expect((await stored()).find((entry) => entry.id === id)).toMatchObject({ endDate: "2026-12-15", amount: 725 });
        await expect(service.editSpend(teamA, id, input({ campaignName: "" }))).rejects.toMatchObject({ statusCode: 409, message: expect.stringContaining("Overlaps spend already saved: Other") });
        await expect(service.editSpend(teamA, id, input({ campaignName: "OTHER" }))).rejects.toMatchObject({ statusCode: 409, message: "There is already spend for these dates: Other, 1 Dec 2026 to 31 Dec 2026. Edit that entry instead." });
        await expect(service.editSpend(teamA, id, input({ amount: "-1" }))).rejects.toMatchObject({ statusCode: 400, message: "The amount can't be negative." });
        expect((await stored()).find((entry) => entry.id === id)).toMatchObject({ campaignName: "Diwali", amount: 725 });
    });

    it("keeps teams apart: another team's entry answers not found and stays as it was", async () => {
        await save([spend()]);
        await save([spend({ amount: 900 })], teamB); // the same spend in another team is its own row
        const [entry] = await stored();
        await expect(service.editSpend(teamB, entry!.id, input())).rejects.toMatchObject({ statusCode: 404 });
        await expect(service.deleteSpend(teamB, entry!.id)).rejects.toMatchObject({ statusCode: 404 });
        expect(await stored()).toEqual([entry]);
        expect(await stored(teamB)).toMatchObject([{ amount: 900 }]);
        await service.deleteSpend(teamA, entry!.id);
        expect(await stored()).toEqual([]);
        await expect(service.deleteSpend(teamA, entry!.id)).rejects.toMatchObject({ statusCode: 404 });
        expect(await stored(teamB)).toHaveLength(1);
    });

    it("saves a full file and lists it in pages, newest first", async () => {
        const rows = Array.from({ length: 5_000 }, (_, i) => spend({ campaignName: `Campaign ${i}`, startDate: i === 7 ? "2026-12-02" : "2026-12-01" }));
        expect((await save(rows)).lines).toHaveLength(5_000);
        await save(rows.map((entry) => ({ ...entry, amount: 501 })));
        expect(await prisma.adSpend.count({ where: { teamId: teamA, amount: 501 } })).toBe(5_000);
        const page = await service.listSpend(teamA, 0);
        expect(page.total).toBe(5_000);
        expect(page.entries).toHaveLength(50);
        expect(page.entries[0]!.campaignName).toBe("Campaign 7");
        const next = await service.listSpend(teamA, 50);
        expect(next.entries.some(({ id }) => page.entries.some((entry) => entry.id === id))).toBe(false);
    }, 60_000);

    it("goes with its team, and does not hold a user back", async () => {
        const [id, user] = [`spend-c-${randomUUID()}`, randomUUID()];
        await prisma.team.create({ data: { id, name: "Ad spend test" } });
        await prisma.user.create({ data: { id: user, email: `${user}@example.test` } });
        await service.saveSpend(id, user, [{ row: 1, spend: spend() }], { entry: "MANUAL", approves: () => true });
        await prisma.user.delete({ where: { id: user } });
        expect(await stored(id)).toHaveLength(1);
        await prisma.team.delete({ where: { id } });
        expect(await prisma.adSpend.count({ where: { teamId: id } })).toBe(0);
    });
});
