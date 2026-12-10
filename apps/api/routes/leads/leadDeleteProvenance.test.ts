import { beforeEach, describe, expect, it, vi } from "vitest";

// In-memory stand-in that enforces LeadDataSource_leadId_fkey (ON DELETE RESTRICT).
const { db, mockPrisma } = vi.hoisted(() => {
    const db = {
        leads: [] as { id: string; teamId: string; hasEmail?: boolean }[],
        sources: [] as { leadId: string }[],
    };
    // Like a PrismaPromise: nothing runs until awaited or handed to $transaction.
    const op = <T,>(run: () => T) => ({
        run,
        then: (ok: any, fail: any) => Promise.resolve().then(run).then(ok, fail),
    });
    const matches = (value: string, filter: any) =>
        typeof filter === "string" ? value === filter : filter.in.includes(value);

    const removeLeads = (where: any) => {
        const doomed = db.leads.filter((l) => matches(l.id, where.id) && l.teamId === where.teamId);
        for (const lead of doomed) {
            if (db.sources.some((s) => s.leadId === lead.id)) throw new Error("LeadDataSource_leadId_fkey");
            if (lead.hasEmail) throw new Error("Email_leadId_fkey");
        }
        db.leads = db.leads.filter((l) => !doomed.includes(l));
        return { count: doomed.length };
    };

    const mockPrisma = {
        $queryRaw: () => op(() => []), // row lock; no effect in memory
        lead: {
            count: ({ where }: any) =>
                op(() => db.leads.filter((l) => matches(l.id, where.id) && l.teamId === where.teamId).length),
            deleteMany: ({ where }: any) => op(() => removeLeads(where)),
            delete: ({ where }: any) =>
                op(() => {
                    if (!removeLeads(where).count) throw new Error("Record to delete does not exist.");
                }),
        },
        leadDataSource: {
            deleteMany: ({ where }: any) =>
                op(() => {
                    const before = db.sources.length;
                    db.sources = db.sources.filter((s) => {
                        const lead = db.leads.find((l) => l.id === s.leadId)!;
                        return !(matches(s.leadId, where.leadId) && lead.teamId === where.lead.teamId);
                    });
                    return { count: before - db.sources.length };
                }),
        },
        $transaction: async (ops: { run: () => unknown }[]) => {
            const snapshot = { leads: [...db.leads], sources: [...db.sources] };
            try {
                return ops.map((o) => o.run());
            } catch (error) {
                Object.assign(db, snapshot);
                throw error;
            }
        },
    };
    return { db, mockPrisma };
});

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/auth", () => ({ getCurrentContext: async () => ({ teamId: "team-1", userId: "user-1" }) }));
vi.mock("@/lib/permissions", () => ({ authorizeRole: async () => undefined, TeamRole: { MEMBER: "MEMBER" } }));
vi.mock("@/lib/apiAuth", () => ({ authorizeApiKey: async () => ({ ok: true, context: { teamId: "team-1" } }) }));
vi.mock("@/lib/apiRateLimit", () => ({ checkApiRateLimit: async () => ({ success: true }) }));

import { bulkService } from "@/modules/bulk/service/BulkService";
import { DELETE as bulkDelete } from "./bulk/route";
import { DELETE as v1Delete } from "../v1/leads/[id]/route";

const paths: [string, (id: string) => Promise<boolean>][] = [
    [
        "DELETE /leads/bulk",
        async (id) => {
            const req = new Request("http://localhost/leads/bulk", { method: "DELETE", body: JSON.stringify({ ids: [id] }) });
            return (await bulkDelete(req as any)).ok;
        },
    ],
    [
        "DELETE /v1/leads/[id]",
        async (id) => {
            const req = new Request(`http://localhost/v1/leads/${id}`, { method: "DELETE" });
            return (await v1Delete(req as any, { params: Promise.resolve({ id }) })).ok;
        },
    ],
    [
        "bulkService.deleteResources",
        async (id) =>
            bulkService.deleteResources("lead", [id], "team-1").then((r) => r.count === 1, () => false),
    ],
];

describe.each(paths)("%s with LeadDataSource rows", (_name, deleteLead) => {
    beforeEach(() => {
        db.leads = [
            { id: "mine", teamId: "team-1" },
            { id: "emailed", teamId: "team-1", hasEmail: true },
            { id: "theirs", teamId: "team-2" },
        ];
        db.sources = [{ leadId: "mine" }, { leadId: "emailed" }, { leadId: "theirs" }];
    });

    it("deletes the lead and its provenance rows", async () => {
        expect(await deleteLead("mine")).toBe(true);
        expect(db.leads.map((l) => l.id)).toEqual(["emailed", "theirs"]);
        expect(db.sources.map((s) => s.leadId)).toEqual(["emailed", "theirs"]);
    });

    it("leaves another team's lead and provenance alone", async () => {
        expect(await deleteLead("theirs")).toBe(false);
        expect(db.leads).toHaveLength(3);
        expect(db.sources).toHaveLength(3);
    });

    it("keeps the provenance rows when the lead delete itself fails", async () => {
        expect(await deleteLead("emailed")).toBe(false);
        expect(db.sources).toHaveLength(3);
    });
});
