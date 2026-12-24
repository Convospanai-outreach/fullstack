import { describe, expect, it, vi } from "vitest";
import { buildSendGateReport } from "./dpdpSendGateReport";

const none = { lawfulBasis: "NONE", sourceUrl: null, publishedBySubject: false };

function fakeDb(leads: Array<Record<string, unknown>>, ledger: Array<Record<string, unknown>>) {
    return {
        team: {
            findMany: vi.fn().mockResolvedValue([
                { id: "t1", name: "Acme", sendSafety: { DPDP_SEND_GATE: true } },
                { id: "t2", name: "Beta", sendSafety: null },
            ]),
        },
        lead: {
            findMany: vi.fn().mockImplementation(async ({ where }: any) => (where.id ? [] : leads.filter((l) => l["teamId"] === where.teamId))),
        },
        consentLedger: {
            findMany: vi.fn().mockImplementation(async ({ where }: any) => ledger.filter((r) => where.leadId.in.includes(r["leadId"]))),
        },
    } as any;
}

describe("buildSendGateReport", () => {
    it("counts, per team, the leads that would be blocked per channel, and whether the gate is on", async () => {
        const leads = [
            { id: "a", teamId: "t1", ...none },
            { id: "b", teamId: "t1", ...none },
            { id: "c", teamId: "t1", lawfulBasis: "PUBLIC_SOURCE", sourceUrl: "https://example.com/p", publishedBySubject: true },
            { id: "d", teamId: "t2", ...none },
        ];
        const ledger = [{ leadId: "a", channel: "EMAIL", status: "GRANTED", revokedAt: null, grantedAt: new Date(1), purpose: "MARKETING_AND_SUPPORT" }];

        const report = await buildSendGateReport(fakeDb(leads, ledger));

        expect(report).toEqual([
            { teamId: "t1", teamName: "Acme", gateOn: true, leads: 3, blockedEmail: 1, blockedWhatsapp: 2 },
            { teamId: "t2", teamName: "Beta", gateOn: false, leads: 1, blockedEmail: 1, blockedWhatsapp: 1 },
        ]);
    });

    it("counts every lead when the last one of a page is deleted before the next page is read", async () => {
        let rows = Array.from({ length: 1002 }, (_, i) => ({ id: String(1000 + i), teamId: "t1", ...none }));
        const db = fakeDb([], []);
        db.lead.findMany.mockImplementation(async ({ where, cursor, skip = 0, take }: any) => {
            let found = rows.filter((l) => l.teamId === where.teamId && (!where.id || l.id > where.id.gt));
            if (cursor) {
                // As Prisma does: a cursor lead that no longer exists gives no rows at all.
                const at = found.findIndex((l) => l.id === cursor.id);
                found = at === -1 ? [] : found.slice(at);
            }
            const page = found.slice(skip, skip + take);
            if (page.length === take) rows = rows.filter((l) => l !== page[take - 1]);
            return page;
        });

        const [acme] = await buildSendGateReport(db);

        expect(acme).toMatchObject({ teamId: "t1", leads: 1002, blockedEmail: 1002, blockedWhatsapp: 1002 });
    });

    it("only reads: no write method is touched", async () => {
        const db = fakeDb([], []);
        await buildSendGateReport(db);
        expect(Object.keys(db.lead)).toEqual(["findMany"]);
        expect(Object.keys(db.consentLedger)).toEqual(["findMany"]);
        expect(Object.keys(db.team)).toEqual(["findMany"]);
    });
});
