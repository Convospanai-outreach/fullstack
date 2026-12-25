import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The real role check runs here, against a fake membership, so "viewer refused" is the app's own rule.
const mocks = vi.hoisted(() => ({
    context: vi.fn(), member: vi.fn(), getSpendReport: vi.fn(),
    saveSpend: vi.fn(), previewSpend: vi.fn(), editSpend: vi.fn(), deleteSpend: vi.fn(), listSpend: vi.fn(),
}));
vi.mock("@/lib/auth", () => ({ getCurrentContext: mocks.context }));
vi.mock("@/lib/db", () => ({ prisma: { teamMember: { findFirst: mocks.member } } }));
vi.mock("@/lib/authzDenied", () => ({ logAuthzDenied: vi.fn() }));
vi.mock("@/modules/growth/adSpendReport", () => ({ getSpendReport: mocks.getSpendReport }));
vi.mock("@/modules/growth/adSpend", () => ({
    saveSpend: mocks.saveSpend, previewSpend: mocks.previewSpend, editSpend: mocks.editSpend, deleteSpend: mocks.deleteSpend, listSpend: mocks.listSpend,
}));

import { planId, type SpendPlan } from "@/modules/growth/adSpendPlan";
import { previousPeriod } from "@/modules/growth/period";
import { GET, POST } from "./route";
import { DELETE, PATCH } from "./[id]/route";
import { GET as LIST } from "./entries/route";
import { POST as IMPORT } from "./import/route";

const NOW = new Date("2026-12-24T08:45:00.000Z");
const URL_BASE = "http://localhost/analytics/ad-spend";
const send = (body: unknown, path = "") => new Request(`${URL_BASE}${path}`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
const at = (id: string) => ({ params: Promise.resolve({ id }) });
const ENTRY = { channel: "meta_ads", campaignName: "Diwali", startDate: "2026-12-01", endDate: "2026-12-31", amount: "1,234.50", currency: "INR" };
const SPEND = { ...ENTRY, amount: 123_450 };
const CSV = "channel,campaign,start date,end date,amount,currency\nmeta_ads,Diwali,2026-12-01,2026-12-31,5,INR\nmeta_ads,B,2026-12-01,2026-12-31,,INR";

describe("ad spend routes", () => {
    beforeEach(() => {
        vi.resetAllMocks();
        vi.spyOn(console, "error").mockImplementation(() => {});
        vi.useFakeTimers({ now: NOW, toFake: ["Date"] });
        mocks.context.mockResolvedValue({ userId: "u", teamId: "A" });
        mocks.member.mockResolvedValue({ role: "member" });
        mocks.getSpendReport.mockResolvedValue({ hasSpend: true, lines: [] });
        mocks.saveSpend.mockResolvedValue({ lines: [{ rows: [1], spend: SPEND, outcome: "add" }], refused: [], saved: true });
        mocks.previewSpend.mockResolvedValue({ lines: [], refused: [] });
        mocks.listSpend.mockResolvedValue({ entries: [], total: 0 });
    });
    afterEach(() => { vi.useRealTimers(); vi.restoreAllMocks(); });

    const writes: Array<[string, () => Promise<Response>]> = [
        ["add", () => POST(send(ENTRY))],
        ["import", () => IMPORT(send({ csv: CSV, seen: "x" }, "/import"))],
        ["preview an import", () => IMPORT(send({ csv: CSV }, "/import"))],
        ["edit", () => PATCH(send(ENTRY), at("x"))],
        ["delete", () => DELETE(send({}), at("x"))],
    ];
    const reads: Array<[string, () => Promise<Response>]> = [
        ["read the report", () => GET(new Request(URL_BASE))],
        ["list the entries", () => LIST(new Request(`${URL_BASE}/entries`))],
    ];
    const untouched = () => { for (const mock of [mocks.saveSpend, mocks.previewSpend, mocks.editSpend, mocks.deleteSpend, mocks.getSpendReport, mocks.listSpend]) expect(mock).not.toHaveBeenCalled(); };

    it.each(writes)("refuses a viewer who tries to %s", async (_name, call) => {
        mocks.member.mockResolvedValue({ role: "viewer" });
        expect((await call()).status).toBe(403);
        untouched();
    });

    it.each([...writes, ...reads])("refuses someone who is signed out or has no role: %s", async (_name, call) => {
        mocks.member.mockResolvedValue(null);
        expect((await call()).status).toBe(403);
        mocks.context.mockResolvedValue({ userId: null, teamId: null });
        expect((await call()).status).toBe(401);
        untouched();
    });

    it("gives a viewer the report, without the right to change it", async () => {
        mocks.member.mockResolvedValue({ role: "viewer" });
        const res = await GET(new Request(`${URL_BASE}?from=2026-12-01T00:00:00.000Z&to=2026-12-08T00:00:00.000Z&teamId=B`));
        expect(res.status).toBe(200);
        const body = await res.json();
        expect(body).toMatchObject({ hasSpend: true, canEdit: false });
        expect(body.channels).toHaveLength(9);
        expect(body.channels.map(({ key }: { key: string }) => key)).not.toContain("not_recorded");
        expect(body.currencies[0]).toBe("INR");
        expect(mocks.getSpendReport).toHaveBeenCalledWith("A", { from: new Date("2026-12-01T00:00:00.000Z"), to: new Date("2026-12-08T00:00:00.000Z") }, new Date("2026-12-08T00:00:00.000Z"));
        mocks.member.mockResolvedValue({ role: "member" });
        expect(await (await GET(new Request(URL_BASE))).json()).toMatchObject({ canEdit: true });
    });

    it("keeps the dates to compare with when This week so far is loaded again after Monday", async () => {
        vi.setSystemTime(new Date("2026-12-29T08:00:00.000Z"));
        await GET(new Request(`${URL_BASE}?from=2026-12-20T18:30:00.000Z&to=${NOW.toISOString()}`));
        const [, period, moment] = mocks.getSpendReport.mock.lastCall!;
        expect(previousPeriod(period, moment).from).toEqual(new Date("2026-12-13T18:30:00.000Z"));
    });

    it("answers 400 for a range over 90 days", async () => {
        const res = await GET(new Request(`${URL_BASE}?from=2026-09-01T00:00:00.000Z&to=2026-12-08T00:00:00.000Z`));
        expect([res.status, (await res.json()).error]).toEqual([400, "The report covers at most 90 days"]);
        expect(mocks.getSpendReport).not.toHaveBeenCalled();
    });

    it("saves a typed entry for the signed-in team", async () => {
        const res = await POST(send({ ...ENTRY, teamId: "B" }));
        expect([res.status, await res.json()]).toEqual([200, { outcome: "add" }]);
        expect(mocks.saveSpend).toHaveBeenCalledWith("A", "u", [{ row: 1, spend: SPEND }], { entry: "MANUAL", approves: expect.any(Function) });
    });

    it("asks before it replaces a different amount, and does it once told to", async () => {
        const plan = { lines: [{ rows: [1], spend: SPEND, outcome: "replace", savedId: "x", previousAmount: 500 }], refused: [] };
        mocks.saveSpend.mockImplementation(async (_team, _user, _rows, { approves }) => ({ ...plan, saved: approves(plan) }));
        const asked = await POST(send(ENTRY));
        expect(asked.status).toBe(409);
        expect(await asked.json()).toMatchObject({ code: "SPEND_EXISTS", previousAmount: 500, amount: 123_450 });
        const done = await POST(send({ ...ENTRY, replaces: 500 }));
        expect([done.status, await done.json()]).toEqual([200, { outcome: "replace", previousAmount: 500 }]);
        // Someone saved another amount since the person was asked, so they are asked again.
        plan.lines[0]!.previousAmount = 900;
        const again = await POST(send({ ...ENTRY, replaces: 500 }));
        expect([again.status, await again.json()]).toEqual([409, expect.objectContaining({ code: "SPEND_EXISTS", previousAmount: 900 })]);
    });

    it("says why an entry is refused", async () => {
        const unreadable = await POST(send({ ...ENTRY, amount: "-1" }));
        expect([unreadable.status, (await unreadable.json()).error]).toEqual([400, "The amount can't be negative."]);
        expect((await POST(send({ ...ENTRY, amount: 5 }))).status).toBe(400);
        expect(mocks.saveSpend).not.toHaveBeenCalled();
        mocks.saveSpend.mockResolvedValue({ lines: [], refused: [{ row: 1, reason: "Overlaps spend already saved." }], saved: true });
        const clash = await POST(send(ENTRY));
        expect([clash.status, (await clash.json()).error]).toEqual([409, "Overlaps spend already saved."]);
    });

    it("previews a file without saving, and reads the file again to save it", async () => {
        const preview = await IMPORT(send({ csv: CSV }, "/import"));
        const shown = { lines: [], refused: [] };
        expect(await preview.json()).toEqual({ needs: [], ...shown, saved: false, seen: planId(shown) });
        const rows = [{ row: 2, spend: { ...SPEND, amount: 500 } }, { row: 3, reason: "There is no amount." }];
        expect(mocks.previewSpend).toHaveBeenCalledWith("A", rows);
        expect(mocks.saveSpend).not.toHaveBeenCalled();
        let now: SpendPlan = shown;
        mocks.saveSpend.mockImplementation(async (_team, _user, _rows, { approves }) => ({ ...now, saved: approves(now) }));
        const save = async () => (await IMPORT(send({ csv: CSV, seen: planId(shown), lines: [{ made: "up" }] }, "/import"))).json();
        expect(await save()).toMatchObject({ saved: true });
        expect(mocks.saveSpend).toHaveBeenCalledWith("A", "u", rows, { entry: "CSV", approves: expect.any(Function) });
        now = { lines: [{ rows: [2], spend: { ...SPEND, channel: "meta_ads" }, outcome: "replace", savedId: "x", previousAmount: 900 }], refused: [] };
        expect(await save()).toMatchObject({ saved: false, lines: [{ previousAmount: 900 }], seen: planId(now) });
    });

    it("asks for a channel the file does not have, even when told to save", async () => {
        const csv = "campaign,start date,end date,amount,currency\nA,2026-12-01,2026-12-31,5,INR";
        expect(await (await IMPORT(send({ csv, seen: "x" }, "/import"))).json()).toEqual({ needs: ["channel"], lines: [], refused: [], saved: false });
        expect(mocks.saveSpend).not.toHaveBeenCalled();
        const bad = await IMPORT(send({ csv: "name\nA" }, "/import"));
        expect([bad.status, (await bad.json()).error]).toEqual([400, expect.stringContaining("The file has no column for")]);
    });

    it("edits and deletes in the signed-in team only, and lists page by page", async () => {
        expect((await PATCH(send({ ...ENTRY, teamId: "B" }), at("x"))).status).toBe(200);
        expect(mocks.editSpend).toHaveBeenCalledWith("A", "x", expect.objectContaining(ENTRY));
        expect((await DELETE(send({}), at("x"))).status).toBe(200);
        expect(mocks.deleteSpend).toHaveBeenCalledWith("A", "x");
        await LIST(new Request(`${URL_BASE}/entries?skip=50`));
        expect(mocks.listSpend).toHaveBeenLastCalledWith("A", 50);
        for (const skip of ["-5", "abc", "1.5"]) {
            await LIST(new Request(`${URL_BASE}/entries?skip=${skip}`));
            expect(mocks.listSpend).toHaveBeenLastCalledWith("A", 0);
        }
    });
});
