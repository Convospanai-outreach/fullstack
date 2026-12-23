/**
 * An import must not undo what another writer saved on the lead meanwhile. The merge is SQL, which the mocked tests
 * can't check. Same guard as crm/deleteLeads.db.test.ts: it writes rows, so it runs only against a throwaway loopback
 * database (CI's API job).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const { meanwhile } = vi.hoisted(() => ({ meanwhile: vi.fn() }));
// Runs between the import's read of the lead and its write.
vi.mock("@/modules/inbox/replySubsequenceService", () => ({ onLeadHumanAction: meanwhile }));

const DISPOSABLE = ["/craftmyfunnel_api_ci", "/cmf_mcp_review"];
const target = (() => { try { return new URL(process.env["DATABASE_URL"] ?? ""); } catch { return null; } })();
const disposable = !!target && ["localhost", "127.0.0.1"].includes(target.hostname) && DISPOSABLE.includes(target.pathname);

describe.skipIf(!disposable)("a CSV import of a saved lead, with a real database", () => {
    let prisma: typeof import("@/lib/db")["prisma"];
    let csvIngestionService: typeof import("./csvIngestionService")["csvIngestionService"];
    const teamId = `csv-db-${randomUUID()}`;
    const linkedIn = "https://www.linkedin.com/in/jane-doe/";

    beforeAll(async () => {
        ({ prisma } = await import("@/lib/db"));
        ({ csvIngestionService } = await import("./csvIngestionService"));
        await prisma.team.create({ data: { id: teamId, name: "CSV import test" } });
    }, 60_000);

    afterAll(async () => {
        if (!prisma) return;
        await prisma.leadDataSource.deleteMany({ where: { lead: { teamId } } });
        await prisma.lead.deleteMany({ where: { teamId } });
        await prisma.campaign.deleteMany({ where: { teamId } });
        await prisma.team.deleteMany({ where: { id: teamId } });
    }, 60_000);

    it.each([["without a campaign", false], ["into a campaign", true]])("keeps a sequence chosen in the extension while the file was read, %s", async (_how, intoCampaign) => {
        const campaign = intoCampaign ? await prisma.campaign.create({ data: { teamId, name: "Campaign" } }) : null;
        const email = `jane-${randomUUID()}@acme.example`;
        const { id } = await prisma.lead.create({ data: { teamId, linkedIn, enrichedData: { industry: "Old" } } });
        const pendingSequence = { sequenceId: "s1" };
        meanwhile.mockImplementationOnce(() => prisma.lead.update({ where: { id }, data: { enrichedData: { industry: "Old", pendingSequence } } }));

        await csvIngestionService.processCSV(`Email,LinkedIn,Industry,Company Size\n${email},${linkedIn},Facility Services,51-200\n`, teamId, undefined, campaign?.id);

        expect(await prisma.lead.findUniqueOrThrow({ where: { id }, select: { email: true, campaignId: true, enrichedData: true } })).toEqual({
            email, campaignId: campaign?.id ?? null, enrichedData: { industry: "Facility Services", company_size: "51-200", pendingSequence },
        });
    }, 60_000);

    it("adds the details to a lead that had none", async () => {
        const { id } = await prisma.lead.create({ data: { teamId, linkedIn } });
        await csvIngestionService.processCSV(`Email,LinkedIn,Industry\nnew-${randomUUID()}@acme.example,${linkedIn},Retail\n`, teamId);
        expect((await prisma.lead.findUniqueOrThrow({ where: { id } })).enrichedData).toEqual({ industry: "Retail" });
    }, 60_000);
});
