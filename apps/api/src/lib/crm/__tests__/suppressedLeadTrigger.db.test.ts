/**
 * The database trigger that saves a suppressed address as do-not-contact.
 *
 * Runs only when DATABASE_URL is a loopback database with a name listed below: it writes rows.
 * It runs in CI's API job. Locally, point DATABASE_URL at a throwaway migrated database.
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const DISPOSABLE = ["/craftmyfunnel_api_ci", "/cmf_mcp_review"];
const target = (() => { try { return new URL(process.env["DATABASE_URL"] ?? ""); } catch { return null; } })();
const disposable = !!target && ["localhost", "127.0.0.1"].includes(target.hostname) && DISPOSABLE.includes(target.pathname);

describe.skipIf(!disposable)("suppressed address on a lead, in a real database", () => {
    let prisma: typeof import("@/lib/db")["prisma"];
    let teamId = "";
    let otherTeamId = "";
    const address = () => `person-${randomUUID()}@example.test`;

    const suppress = (email: string, reason: string, team = teamId) =>
        prisma.suppressionEntry.create({ data: { teamId: team, email, reason } });
    const addLead = (data: { email?: string; status?: string; consentObtained?: boolean }) =>
        prisma.lead.create({ data: { teamId, ...data } });

    beforeAll(async () => {
        ({ prisma } = await import("@/lib/db"));
        teamId = (await prisma.team.create({ data: { name: `suppression ${randomUUID()}` } })).id;
        otherTeamId = (await prisma.team.create({ data: { name: `suppression ${randomUUID()}` } })).id;
    });

    afterAll(async () => {
        const ids = [teamId, otherTeamId].filter(Boolean);
        await prisma.lead.deleteMany({ where: { teamId: { in: ids } } });
        await prisma.team.deleteMany({ where: { id: { in: ids } } });
    });

    it.each(["OPT_OUT", "UNSUBSCRIBE", "SPAM_COMPLAINT", "MANUAL"])("saves a new lead as DNC for %s", async (reason) => {
        const email = address();
        await suppress(email, reason);
        const lead = await addLead({ email: `  ${email.toUpperCase()} `, consentObtained: true });
        expect(lead).toMatchObject({ status: "DNC", consentObtained: false });
    });

    it("matches an address padded with tabs and line breaks", async () => {
        const email = address();
        await suppress(email, "OPT_OUT");
        expect((await addLead({ email: `\t${email}\r\n` })).status).toBe("DNC");
    });

    it("leaves a lead alone when the address only bounced", async () => {
        const email = address();
        await suppress(email, "BOUNCE");
        expect((await addLead({ email })).status).toBe("NEW");
    });

    it("ignores another team's suppression list", async () => {
        const email = address();
        await suppress(email, "OPT_OUT", otherTeamId);
        expect((await addLead({ email })).status).toBe("NEW");
    });

    it("covers createMany", async () => {
        const email = address();
        await suppress(email, "OPT_OUT");
        await prisma.lead.createMany({ data: [{ teamId, email }] });
        expect(await prisma.lead.findFirst({ where: { teamId, email } })).toMatchObject({ status: "DNC" });
    });

    it("applies when a suppressed address is added to an existing lead", async () => {
        const email = address();
        await suppress(email, "OPT_OUT");
        const { id } = await addLead({});
        const lead = await prisma.lead.update({ where: { id }, data: { email } });
        expect(lead.status).toBe("DNC");
    });

    it("does not undo a status lifted by hand when the same address is saved again", async () => {
        const email = address();
        await suppress(email, "OPT_OUT");
        const { id } = await addLead({ email });
        await prisma.lead.update({ where: { id }, data: { status: "NEW" } });
        const lead = await prisma.lead.update({ where: { id }, data: { email, fullName: "Test Person" } });
        expect(lead.status).toBe("NEW");
    });

    it("keeps a status that already means do not contact", async () => {
        const email = address();
        await suppress(email, "OPT_OUT");
        expect((await addLead({ email, status: "OPT_OUT" })).status).toBe("OPT_OUT");
    });

    it("keeps a deleted opted-out person do-not-contact when they are imported again", async () => {
        const { deleteLeads } = await import("@/lib/crm/deleteLeads");
        const email = address();
        const { id } = await addLead({ email, status: "DNC" });
        await deleteLeads(teamId, [id]);
        expect((await addLead({ email })).status).toBe("DNC");
    });
});
