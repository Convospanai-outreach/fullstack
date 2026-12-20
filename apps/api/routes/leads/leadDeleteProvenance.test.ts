import { beforeEach, describe, expect, it, vi } from "vitest";

// In-memory stand-in that enforces every ON DELETE RESTRICT foreign key to Lead.
const { db, mockPrisma, CHILDREN, TABLES, locks } = vi.hoisted(() => {
    const CHILDREN = [
        "leadDataSource", "email", "generation", "conversationEntry", "conversationThread",
        "whatsAppMessage", "meetingCoordinationQueue", "consentLedger", "replyTracker",
    ] as const;
    const TABLES = [
        "lead", ...CHILDREN, "emailEvent", "suppressionEntry", "aiDraftBatchItem", "verificationLog", "overseerNudge",
        "task", "dmFlowRun", "approvalRequest", "meeting", "keywordTriggerReply", "sequenceStepRun",
    ] as const;
    const db: Record<string, any[]> = {};

    const matches = (row: any, where: any): boolean =>
        Object.entries(where).every(([key, filter]: [string, any]) => {
            if (key === "OR") return filter.some((part: any) => matches(row, part));
            if (key === "events") return (row.events ?? []).some((event: any) => matches(event, filter.some));
            if (filter && typeof filter === "object") return filter.in.includes(row[key]);
            return row[key] === filter;
        });
    const table = (name: string) => ({
        findMany: async ({ where }: any) => db[name]!.filter((row) => matches(row, where)).map((row) => ({ ...row })),
        count: async ({ where }: any) => db[name]!.filter((row) => matches(row, where)).length,
        createMany: async ({ data, skipDuplicates }: any) => {
            // SuppressionEntry is unique per team and email: skipDuplicates keeps the row already there.
            const fresh = skipDuplicates && name === "suppressionEntry"
                ? data.filter((row: any) => !db[name]!.some((old) => old.teamId === row.teamId && old.email === row.email))
                : data;
            db[name]!.push(...fresh);
            return { count: fresh.length };
        },
        updateMany: async ({ where, data }: any) => {
            const rows = db[name]!.filter((row) => matches(row, where));
            rows.forEach((row) => Object.assign(row, data));
            return { count: rows.length };
        },
        deleteMany: async ({ where }: any) => {
            const doomed = db[name]!.filter((row) => matches(row, where));
            if (name === "lead") {
                for (const child of CHILDREN) {
                    if (db[child]!.some((row) => doomed.some((lead) => lead.id === row.leadId))) {
                        throw new Error(`${child}_leadId_fkey`);
                    }
                }
            }
            db[name] = db[name]!.filter((row) => !doomed.includes(row));
            return { count: doomed.length };
        },
    });
    const mockPrisma: any = Object.fromEntries(TABLES.map((name) => [name, table(name)]));
    // The row lock has no effect in memory, so record what it asked for and what still existed then.
    const locks: { sql: string; values: unknown[]; leads: number }[] = [];
    mockPrisma.$queryRaw = async (sql: TemplateStringsArray, ...values: unknown[]) => {
        locks.push({ sql: sql.join("?"), values, leads: db.lead!.length });
        return [];
    };
    // Stands in for the one statement that scrubs kept events; deleteLeads.db.test.ts runs the real SQL.
    mockPrisma.$executeRaw = async (sql: TemplateStringsArray, emailIds: string[], leadIds: string[]) => {
        if (!sql.join("?").includes('"EmailEvent"')) return 0;
        for (const event of db.emailEvent!) {
            if (event.type === "UNSUBSCRIBE_TOKEN" || !event.payload || !(emailIds.includes(event.emailId) || leadIds.includes(event.leadId))) continue;
            const { recipient: _recipient, ...rest } = event.payload;
            event.payload = "subject" in rest ? { ...rest, subject: "" } : rest;
        }
        return 0;
    };
    mockPrisma.$transaction = async (run: (tx: any) => Promise<unknown>) => {
        const snapshot = structuredClone(db);
        try {
            return await run(mockPrisma);
        } catch (error) {
            Object.assign(db, snapshot);
            throw error;
        }
    };
    return { db, mockPrisma, CHILDREN, TABLES, locks };
});

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/auth", () => ({ getCurrentContext: async () => ({ teamId: "team-1", userId: "user-1" }) }));
vi.mock("@/lib/permissions", () => ({ authorizeRole: async () => undefined, forbiddenUnlessRole: async () => null, TeamRole: { MEMBER: "MEMBER" } }));
vi.mock("@/lib/apiAuth", () => ({ authorizeApiKey: async () => ({ ok: true, context: { teamId: "team-1" } }) }));
vi.mock("@/lib/apiRateLimit", () => ({ checkApiRateLimit: async () => ({ success: true }) }));

import { bulkService } from "@/modules/bulk/service/BulkService";
import { hashContact } from "../../../../packages/db/leadDeletion";
import { DELETE as bulkDelete } from "./bulk/route";
import { DELETE as v1Delete } from "../v1/leads/[id]/route";
import { POST as bulkAction } from "../bulk/action/route";

const lead = (id: string, extra: object = {}) =>
    ({ id, teamId: "team-1", email: `${id}@example.com`, phone: null, whatsappNumber: null, status: "NEW", ...extra });

// Every kind of row a contacted lead can have, for one lead id.
function contacted(leadId: string) {
    for (const child of CHILDREN) {
        if (child !== "email") db[child]!.push({ leadId, ipAddress: "192.0.2.1", notes: "note", proof: "form-1" });
    }
    db["email"]!.push(
        { id: `${leadId}-sent`, leadId, status: "sent", trackingId: `${leadId}-token`, subject: "Hi", body: "Hello" },
        { id: `${leadId}-draft`, leadId, status: "draft", trackingId: null, subject: "Hi", body: "Hello" },
    );
}

beforeEach(() => {
    for (const name of TABLES) db[name] = [];
    db["lead"] = [
        lead("mine", { phone: "+10000000001" }),
        lead("optedout", { status: "DNC" }),
        lead("nomail", { status: "DNC", email: null, phone: "+10000000002" }),
        lead("theirs", { teamId: "team-2" }),
    ];
    for (const id of ["mine", "optedout", "nomail", "theirs"]) contacted(id);
});

const paths: [string, (ids: string) => Promise<number>][] = [
    [
        "DELETE /leads/bulk",
        async (id) => {
            const req = new Request("http://localhost/leads/bulk", { method: "DELETE", body: JSON.stringify({ ids: [id] }) });
            return (await bulkDelete(req as any)).status;
        },
    ],
    [
        "DELETE /v1/leads/[id]",
        async (id) => {
            const req = new Request(`http://localhost/v1/leads/${id}`, { method: "DELETE" });
            return (await v1Delete(req as any, { params: Promise.resolve({ id }) })).status;
        },
    ],
    [
        "POST /bulk/action",
        async (id) => {
            const body = JSON.stringify({ action: "delete", type: "lead", ids: [id] });
            const res = await bulkAction(new Request("http://localhost/bulk/action", { method: "POST", body }));
            return res.ok && (await res.json()).result.count !== 1 ? 404 : res.status;
        },
    ],
    [
        "bulkService.deleteResources",
        async (id) =>
            bulkService.deleteResources("lead", [id], "team-1").then(
                (r) => (r.count === 1 ? 200 : 404),
                (error) => error.statusCode,
            ),
    ],
];

const rowsFor = (name: string, leadId: string) => db[name]!.filter((row) => row.leadId === leadId);

describe.each(paths)("%s for a contacted lead", (_name, deleteLead) => {
    it("deletes the lead, keeping sent mail and consent without it", async () => {
        expect(await deleteLead("mine")).toBe(200);

        expect(db["lead"]!.map((l) => l.id)).not.toContain("mine");
        for (const child of CHILDREN) expect(rowsFor(child, "mine")).toEqual([]);
        expect(db["email"]!.find((e) => e.id === "mine-sent")).toMatchObject({ leadId: null, subject: "", body: "" });
        expect(db["email"]!.find((e) => e.id === "mine-draft")).toBeUndefined();
        expect(db["consentLedger"]!.filter((c) => c.leadId === null)).toEqual([
            expect.objectContaining({
                teamId: "team-1",
                emailHash: hashContact("team-1", "email", "mine@example.com"),
                phoneHash: hashContact("team-1", "phone", "+10000000001"),
                ipAddress: null,
                notes: null,
                proof: "form-1",
            }),
        ]);
        expect(db["emailEvent"]).toEqual([
            expect.objectContaining({
                teamId: "team-1",
                type: "UNSUBSCRIBE_TOKEN",
                providerMessageId: "mine-token",
                payload: { recipient: "mine@example.com" },
            }),
        ]);
        expect(db["suppressionEntry"]).toEqual([]);
    });

    it("locks the team's leads before removing anything", async () => {
        locks.length = 0;
        const before = db.lead!.length;
        await deleteLead("mine");

        // The landing submission lookup is a second raw query; the lock still comes first.
        expect(locks.filter((lock) => lock.sql.includes("FOR UPDATE"))).toHaveLength(1);
        expect(locks[0]!.sql).toContain('FROM "Lead"');
        expect(locks[0]!.sql).toContain("FOR UPDATE");
        expect(locks[0]!.values).toEqual([["mine"], "team-1"]);
        expect(locks[0]!.leads).toBe(before);
    });

    it("files each consent row under the number its channel used", async () => {
        db.lead!.find((l) => l.id === "mine")!.whatsappNumber = "+10000000009";
        db.consentLedger = [{ leadId: "mine", channel: "PHONE" }, { leadId: "mine", channel: "WHATSAPP" }];
        await deleteLead("mine");

        expect(db.consentLedger!.map((row) => [row.channel, row.phoneHash])).toEqual([
            ["PHONE", hashContact("team-1", "phone", "+10000000001")],
            ["WHATSAPP", hashContact("team-1", "phone", "+10000000009")],
        ]);
    });

    it("blanks the subject copied onto a kept email's events", async () => {
        db.emailEvent = [{ id: "event-1", emailId: "mine-sent", type: "SENT", payload: { subject: "Hi Jane", threadId: "thread-1" } }];
        await deleteLead("mine");

        expect(db.emailEvent!.find((e) => e.id === "event-1")!.payload).toEqual({ subject: "", threadId: "thread-1" });
    });

    it("takes the address off kept events, but not off the unsubscribe token", async () => {
        db.emailEvent = [
            { id: "bounce", emailId: "mine-sent", type: "BOUNCED", payload: { recipient: "mine@example.com", recipientProvider: "google" } },
            { id: "by-lead", emailId: null, leadId: "mine", type: "COMPLAINED", payload: { recipient: "mine@example.com" } },
            { id: "token", emailId: null, leadId: "mine", type: "UNSUBSCRIBE_TOKEN", payload: { recipient: "mine@example.com" } },
        ];
        await deleteLead("mine");

        const kept = Object.fromEntries(db.emailEvent!.map((event) => [event.id, event.payload]));
        expect(kept["bounce"]).toEqual({ recipientProvider: "google" });
        expect(kept["by-lead"]).toEqual({});
        expect(kept["token"]).toEqual({ recipient: "mine@example.com" });
    });

    it("suppresses an opted-out lead's address before deleting it", async () => {
        expect(await deleteLead("optedout")).toBe(200);
        expect(db["suppressionEntry"]).toEqual([
            expect.objectContaining({ teamId: "team-1", email: "optedout@example.com", reason: "OPT_OUT" }),
        ]);
    });

    it("turns an existing bounce entry into an opt-out", async () => {
        db["suppressionEntry"] = [{ teamId: "team-1", email: "optedout@example.com", reason: "BOUNCE" }];
        expect(await deleteLead("optedout")).toBe(200);
        expect(db["suppressionEntry"]).toEqual([expect.objectContaining({ reason: "OPT_OUT" })]);
    });

    it("refuses an opted-out lead with no email, changing nothing", async () => {
        expect(await deleteLead("nomail")).toBe(409);
        expect(db["lead"]).toHaveLength(4);
        expect(db["email"]).toHaveLength(8);
        expect(db["consentLedger"]).toHaveLength(4);
    });

    it("leaves another team's lead and rows alone", async () => {
        expect(await deleteLead("theirs")).not.toBe(200);
        expect(db["lead"]).toHaveLength(4);
        for (const child of CHILDREN) expect(rowsFor(child, "theirs").length).toBeGreaterThan(0);
    });
});

describe("hashContact", () => {
    it("gives one hash for one address however it is typed", () => {
        expect(hashContact("team-1", "email", " Jane.Doe@Example.com ")).toBe(hashContact("team-1", "email", "jane.doe@example.com"));
        expect(hashContact("team-1", "phone", "+1 (000) 000-0001")).toBe(hashContact("team-1", "phone", "+10000000001"));
        expect(hashContact("team-1", "phone", "+10000000001")).not.toBe(hashContact("team-1", "phone", "+10000000002"));
        // The same person in two workspaces must not be linkable.
        expect(hashContact("team-1", "email", "jane@example.com")).not.toBe(hashContact("team-2", "email", "jane@example.com"));
    });

    it("does not store the value, and has no hash for a missing one", () => {
        expect(hashContact("team-1", "email", "jane@example.com")).toMatch(/^[0-9a-f]{64}$/);
        expect(hashContact("team-1", "email", "  ")).toBeNull();
        expect(hashContact("team-1", "phone", null)).toBeNull();
    });
});
