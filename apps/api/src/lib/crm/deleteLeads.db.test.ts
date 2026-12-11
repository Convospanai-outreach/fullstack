/**
 * deleteLeads() against a real, migrated Postgres: the foreign keys, the row lock and the SQL the in-memory
 * tests can't check. Same guard as mcp/approval.db.test.ts: it writes rows, so it runs only against a
 * throwaway loopback database (CI's API job).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { hashContact, recordSendAfterDelete } from "../../../../../packages/db/leadDeletion";

const DISPOSABLE = ["/craftmyfunnel_api_ci", "/cmf_mcp_review"];
const target = (() => { try { return new URL(process.env["DATABASE_URL"] ?? ""); } catch { return null; } })();
const disposable = !!target && ["localhost", "127.0.0.1"].includes(target.hostname) && DISPOSABLE.includes(target.pathname);

describe.skipIf(!disposable)("deleteLeads with a real database", () => {
    let prisma: typeof import("@/lib/db")["prisma"];
    const run = randomUUID();
    const teamId = `delete-db-${run}`;
    const ids = { campaign: `${run}-campaign`, lead: `${run}-lead`, sent: `${run}-sent`, draft: `${run}-draft` };

    beforeAll(async () => {
        ({ prisma } = await import("@/lib/db"));
        await prisma.team.create({ data: { id: teamId, name: "Lead delete test" } });
        await prisma.campaign.create({ data: { id: ids.campaign, name: "Campaign", teamId } });
        await prisma.lead.create({ data: { id: ids.lead, teamId, email: "gone@example.com", phone: "+10000000001", whatsappNumber: "+10000000009" } });
        for (const [id, status] of [[ids.sent, "sent"], [ids.draft, "draft"]] as const) {
            await prisma.email.create({ data: { id, status, leadId: ids.lead, campaignId: ids.campaign, subject: "Hi Jane", body: "Hello Jane" } });
        }
        await prisma.emailEvent.create({ data: { teamId, emailId: ids.sent, leadId: ids.lead, type: "SENT", providerMessageId: ids.sent, payload: { subject: "Hi Jane", threadId: "thread-1" } } });
        await prisma.emailEvent.create({ data: { teamId, emailId: ids.sent, leadId: ids.lead, type: "BOUNCED", providerMessageId: `${ids.sent}-bounce`, payload: { recipient: "gone@example.com", bounceType: "Transient" } } });
        for (const channel of ["PHONE", "WHATSAPP"]) {
            await prisma.consentLedger.create({ data: { leadId: ids.lead, channel, purpose: "Marketing", ipAddress: "192.0.2.1" } });
        }
    }, 60_000);

    afterAll(async () => {
        if (!prisma) return;
        await prisma.emailEvent.deleteMany({ where: { teamId } });
        await prisma.email.deleteMany({ where: { campaignId: ids.campaign } });
        await prisma.consentLedger.deleteMany({ where: { OR: [{ teamId }, { leadId: ids.lead }] } });
        await prisma.lead.deleteMany({ where: { teamId } });
        await prisma.campaign.deleteMany({ where: { teamId } });
        await prisma.team.delete({ where: { id: teamId } });
    });

    it("deletes a lead that was never emailed", async () => {
        const { id } = await prisma.lead.create({ data: { teamId, email: "never@example.com" } });
        const { deleteLeads } = await import("./deleteLeads");

        await expect(deleteLeads(teamId, [id])).resolves.toEqual({ count: 1 });
    }, 60_000);

    it("deletes a contacted lead, keeping the send and consent records without it", async () => {
        const { deleteLeads } = await import("./deleteLeads");
        await expect(deleteLeads(teamId, [ids.lead])).resolves.toEqual({ count: 1 });

        expect(await prisma.lead.count({ where: { id: ids.lead } })).toBe(0);
        const emails = await prisma.email.findMany({ where: { campaignId: ids.campaign }, select: { id: true, leadId: true, subject: true, body: true } });
        expect(emails).toEqual([{ id: ids.sent, leadId: null, subject: "", body: "" }]);
        const sent = await prisma.emailEvent.findFirstOrThrow({ where: { teamId, type: "SENT" } });
        expect(sent.payload).toEqual({ subject: "", threadId: "thread-1" });
        const bounced = await prisma.emailEvent.findFirstOrThrow({ where: { teamId, type: "BOUNCED" } });
        expect(bounced.payload).toEqual({ bounceType: "Transient" });
        const token = await prisma.emailEvent.findFirstOrThrow({ where: { teamId, type: "UNSUBSCRIBE_TOKEN" } });
        expect(token.payload).toEqual({ recipient: "gone@example.com" });
        const consent = await prisma.consentLedger.findMany({ where: { teamId }, orderBy: { channel: "asc" } });
        expect(consent.map((row) => [row.channel, row.leadId, row.ipAddress, row.phoneHash])).toEqual([
            ["PHONE", null, null, hashContact(teamId, "phone", "+10000000001")],
            ["WHATSAPP", null, null, hashContact(teamId, "phone", "+10000000009")],
        ]);
    }, 60_000);

    it("records a send that finished after its lead was deleted", async () => {
        const kept = await recordSendAfterDelete(prisma, teamId, "Late@example.com", { campaignId: ids.campaign, status: "sent", trackingId: `${run}-late` });

        expect(kept).toMatchObject({ leadId: null, subject: "", body: "", status: "sent" });
        const token = await prisma.emailEvent.findFirstOrThrow({ where: { teamId, providerMessageId: `${run}-late` } });
        expect(token).toMatchObject({ type: "UNSUBSCRIBE_TOKEN", payload: { recipient: "late@example.com" } });
    }, 60_000);
});
