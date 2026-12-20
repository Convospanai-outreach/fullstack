/**
 * What a lead delete erases beyond the rows whose foreign keys would block it. The raw SQL and the real
 * foreign keys are covered by deleteLeads.db.test.ts.
 */
import { describe, expect, it, vi } from "vitest";
import { deleteLeadsWithRecords, hashContact } from "../../../../../packages/db/leadDeletion";

const consent = { given: true, text: "Email me", at: "2026-12-01T00:00:00.000Z" };

function fakeDb(landingRows: unknown[]) {
    const models: Record<string, Record<string, ReturnType<typeof vi.fn>>> = {};
    const model = (name: string) => (models[name] ??= {
        findMany: vi.fn().mockResolvedValue(name === "lead" ? [{ id: "lead-1", email: " Jane@Example.com ", phone: null, whatsappNumber: null, status: "NEW" }] : []),
        createMany: vi.fn(), update: vi.fn(), updateMany: vi.fn(), deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
    });
    // The first raw query is the row lock, the second finds the landing submissions.
    const $queryRaw = vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce(landingRows);
    const $executeRaw = vi.fn();
    const tx = new Proxy({ $queryRaw, $executeRaw } as Record<string, unknown>, {
        get: (target, key: string) => target[key] ?? (key === "then" ? undefined : model(key)),
    });
    const sql = () => $executeRaw.mock.calls.map(([strings]) => (strings as TemplateStringsArray).join("?"));
    return { db: { $transaction: (run: (t: unknown) => unknown) => run(tx) }, model, sql };
}

const run = (db: ReturnType<typeof fakeDb>["db"]) => deleteLeadsWithRecords(db as never, "team-1", ["lead-1"], () => false);
const byLead = { leadId: { in: ["lead-1"] } };

describe("deleteLeadsWithRecords - data with no blocking foreign key", () => {
    it.each(["aiDraftBatchItem", "verificationLog", "overseerNudge", "task", "dmFlowRun"])("erases %s rows", async (name) => {
        const { db, model } = fakeDb([]);
        await run(db);
        expect(model(name).deleteMany).toHaveBeenCalledWith({ where: byLead });
    });

    it("blanks meetings, keyword replies and step errors but keeps the rows", async () => {
        const { db, model } = fakeDb([]);
        await run(db);
        expect(model("meeting").updateMany).toHaveBeenCalledWith({ where: byLead, data: { title: "Deleted lead", notes: null } });
        expect(model("keywordTriggerReply").updateMany).toHaveBeenCalledWith({ where: byLead, data: { personKey: "", personHandle: null, commentId: null, messageId: null, lastError: null, leadId: null } });
        expect(model("sequenceStepRun").updateMany).toHaveBeenCalledWith({ where: byLead, data: { errorMessage: null } });
    });

    it("does not send a queued keyword reply, and erases held messages", async () => {
        const { db, model } = fakeDb([]);
        await run(db);
        expect(model("keywordTriggerReply").updateMany).toHaveBeenCalledWith({ where: { ...byLead, status: "PENDING" }, data: { status: "SKIPPED" } });
        expect(model("keywordTriggerReply").updateMany).toHaveBeenCalledWith({ where: { ...byLead, publicStatus: "PENDING" }, data: { publicStatus: "SKIPPED" } });
    });

    it("strips a landing submission to its consent answer and a hash of the address", async () => {
        const { db, model } = fakeDb([{ id: "ll-1", email: "jane@example.com", sessionId: "s-1", rawPayload: { answers: { q: "a" }, consent } }]);
        await run(db);
        expect(model("landingLead").update).toHaveBeenCalledWith({
            where: { id: "ll-1" },
            data: {
                name: null, email: null, phone: null, company: null, title: null, ipAddress: null, userAgent: null,
                socialToken: null, referrer: null, whatsappConsent: null,
                rawPayload: { consent, emailHash: hashContact("team-1", "email", "jane@example.com") },
            },
        });
        expect(model("blindIndex").deleteMany).toHaveBeenCalledWith({ where: { teamId: "team-1", entityType: "LandingLead", entityId: { in: ["ll-1"] } } });
    });

    // The statements themselves run against Postgres in deleteLeads.db.test.ts.
    it("cleans the copies held in events and jobs", async () => {
        const { db, model, sql } = fakeDb([{ id: "ll-1", email: "jane@example.com", sessionId: "s-1", rawPayload: null }]);
        await run(db);
        const statements = sql().join("\n");
        expect(statements).toContain('UPDATE "LandingEvent"');
        // Held messages are filed under "leadId:CHANNEL", held drafts under the email's id.
        expect(statements).toContain('DELETE FROM "ApprovalRequest"');
        expect(statements).toContain('split_part("entityId"');
        expect(statements).toContain(`"payload" ->> 'leadId'`);
        expect(statements).toContain('DELETE FROM "Job"');
        expect(statements).toContain("'precomputedDraft'");
        expect(statements).toContain("- 'subject' - 'body'");
        expect(statements).toContain("'fbc'");
        expect(model("outboxEvent").deleteMany).toHaveBeenCalledWith({ where: { teamId: "team-1", eventType: "LANDING_META_LEAD_CAPI", aggregateId: { in: ["ll-1"] } } });
    });

    it("leaves nothing of a landing submission that had no consent box", async () => {
        const { db, model } = fakeDb([{ id: "ll-1", email: "jane@example.com", sessionId: null, rawPayload: null }]);
        await run(db);
        expect(model("landingLead").update.mock.calls[0]?.[0].data.rawPayload).toEqual({});
    });
});
