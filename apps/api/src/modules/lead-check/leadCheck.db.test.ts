/**
 * Which leads the sweep finds is SQL, which the mocked tests can't check. Same guard as crm/deleteLeads.db.test.ts:
 * it writes rows, so it runs only against a throwaway loopback database (CI's API job).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, expect, it, describe, vi } from "vitest";

const { judgeLeadFit } = vi.hoisted(() => ({ judgeLeadFit: vi.fn() }));
vi.mock("@/lib/ai/jev", () => ({ NOUL_YES: 0.7, judgeLeadFit }));

const DISPOSABLE = ["/craftmyfunnel_api_ci", "/cmf_mcp_review"];
const target = (() => { try { return new URL(process.env["DATABASE_URL"] ?? ""); } catch { return null; } })();
const disposable = !!target && ["localhost", "127.0.0.1"].includes(target.hostname) && DISPOSABLE.includes(target.pathname);

describe.skipIf(!disposable)("the lead check sweep with a real database", () => {
    let prisma: typeof import("@/lib/db")["prisma"];
    let runLeadChecks: typeof import("./leadCheckService")["runLeadChecks"];
    const teamId = `check-db-${randomUUID()}`;

    beforeAll(async () => {
        ({ prisma } = await import("@/lib/db"));
        ({ runLeadChecks } = await import("./leadCheckService"));
    }, 60_000);

    afterAll(async () => {
        if (!prisma) return;
        await prisma.lead.deleteMany({ where: { teamId } });
        await prisma.campaign.deleteMany({ where: { teamId } });
        await prisma.iCP.deleteMany({ where: { teamId } });
        await prisma.team.deleteMany({ where: { id: teamId } });
    }, 60_000);

    it("asks Jev again when what the team sells changed, and not when another setting of the team did", async () => {
        judgeLeadFit.mockResolvedValue({ noSay: 0, outsideIndustry: 0, sellerOrCompetitor: 0 });
        await prisma.team.create({ data: { id: teamId, name: "Lead check test" } });
        const icp = await prisma.iCP.create({ data: { teamId, name: "Hospitals", criteria: { buyerTitles: ["Facility Head"], geographies: ["India"] } } });
        const campaign = await prisma.campaign.create({ data: { teamId, name: "Campaign", icpId: icp.id } });
        await prisma.lead.create({ data: { teamId, campaignId: campaign.id, jobTitle: "Facility Head", location: "Mumbai, India" } });
        const soldTo = async (aiConfig?: object) => {
            if (aiConfig) await prisma.team.update({ where: { id: teamId }, data: { aiConfig } });
            judgeLeadFit.mockClear();
            await runLeadChecks();
            return judgeLeadFit.mock.calls.filter(([, team]) => team === teamId).map(([asked]) => asked.weSell);
        };
        const offer = { products_or_services: ["Facility management"], value_proposition: "One vendor" };

        expect(await soldTo()).toEqual([undefined]); // new lead, no website scan yet
        expect(await soldTo()).toEqual([]);
        expect(await soldTo({ companyProfile: offer })).toEqual(["Facility management. One vendor"]);
        expect(await soldTo({ tone: "warm", companyProfile: { ...offer, summary: "Rewritten" } })).toEqual([]);
        expect(await soldTo({ companyProfile: { ...offer, value_proposition: "Half the cost" } })).toEqual(["Facility management. Half the cost"]);
        expect(await soldTo()).toEqual([]);
    });
});
