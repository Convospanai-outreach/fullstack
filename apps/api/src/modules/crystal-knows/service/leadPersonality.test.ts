import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({ find: vi.fn(), guidance: vi.fn(), current: vi.fn(), update: vi.fn(), sources: vi.fn() }));
vi.mock("./crystalService", () => ({ CrystalService: { findOrCreateProfile: h.find, generatePersonalityGuidance: h.guidance } }));
vi.mock("@/lib/db", () => ({ prisma: { lead: { findUnique: h.current, update: h.update } } }));
vi.mock("@/lib/crm/leadDataSource", () => ({ recordLeadDataSources: h.sources }));

import { lookUpLeadPersonality } from "./leadPersonality";

beforeEach(() => {
    vi.clearAllMocks();
    h.find.mockResolvedValue({ state: "found", profile: { id: "cp-1", personalities: { disc_type: "Di" } } });
    h.guidance.mockResolvedValue({ prompt: "Be brief.", discType: "Di", archetype: "Driver" });
    h.current.mockResolvedValue({ enrichedData: { hunter: { score: 90 } } });
});

describe("lookUpLeadPersonality", () => {
    it("uses the lead's own record id, so enrichment and the capsule never buy the same lead twice", async () => {
        await lookUpLeadPersonality("team-a", "lead-1", { full_name: "Priya Nair" });
        expect(h.find).toHaveBeenCalledWith("team-a", { full_name: "Priya Nair" }, { recordId: "lead:lead-1", maxWaitMs: 20_000 });
    });

    it("stores the profile and guidance beside the lead's other enrichment", async () => {
        await lookUpLeadPersonality("team-a", "lead-1", { email: "p@example.com" });
        const data = h.update.mock.calls[0]![0];
        expect(data.where).toEqual({ id: "lead-1" });
        expect(data.data.enrichedData.hunter).toEqual({ score: 90 });
        expect(data.data.enrichedData.crystalKnows).toMatchObject({ profileId: "cp-1", personalities: { disc_type: "Di" }, guidance: { prompt: "Be brief.", discType: "Di", archetype: "Driver" } });
        expect(h.sources).toHaveBeenCalledWith([{ leadId: "lead-1", field: "enrichedData.crystalKnows", source: "CRYSTAL_KNOWS", value: "cp-1" }]);
    });

    it.each([[{ state: "not_found" }], [{ state: "pending", jobId: "j" }], [{ state: "not_configured" }], [{ state: "error", error: "x" }]])(
        "stores nothing for %o",
        async (result) => {
            h.find.mockResolvedValue(result);
            expect(await lookUpLeadPersonality("team-a", "lead-1", { email: "p@example.com" })).toEqual(result);
            expect(h.update).not.toHaveBeenCalled();
        }
    );
});
