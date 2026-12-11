import { describe, expect, it, vi } from "vitest";

// The lead page loads from this web route, so the ICP fit breakdown has to come from here.
const { mockLead, mockIcp } = vi.hoisted(() => ({ mockLead: { findFirst: vi.fn() }, mockIcp: { findFirst: vi.fn() } }));
vi.mock("@/lib/auth", () => ({ getCurrentContext: vi.fn(async () => ({ userId: "user-1", teamId: "team-1" })) }));
vi.mock("@/lib/db", () => ({ prisma: { lead: mockLead, iCP: mockIcp } }));

import { GET } from "@/app/api/leads/[id]/route";

const lead = {
    id: "lead-1", jobTitle: "CMO", domain: "example.com", enrichedData: {}, intentScore: null,
    campaign: { id: "c1", name: "C", status: "DRAFT", icpId: "icp-1" }, consentLedger: [],
};
const load = async () => (await GET(new Request("http://localhost/api/leads/lead-1"), { params: Promise.resolve({ id: "lead-1" }) })).json();

describe("GET /api/leads/[id]", () => {
    it("returns the fit view for a lead in a campaign with an ICP, read within the team", async () => {
        mockLead.findFirst.mockResolvedValue(lead);
        mockIcp.findFirst.mockResolvedValue({ name: "Agencies", criteria: { jobTitles: ["CMO"] } });
        const body = await load();
        expect(body.icpFitView).toMatchObject({ icpName: "Agencies", fit: 100 });
        expect(body.campaign.id).toBe("c1");
        expect(mockIcp.findFirst.mock.calls[0]![0].where).toEqual({ id: "icp-1", teamId: "team-1" });
    });

    it("returns no view for a lead outside any ICP", async () => {
        mockLead.findFirst.mockResolvedValue({ ...lead, campaign: null });
        expect((await load()).icpFitView).toBeNull();
    });
});
