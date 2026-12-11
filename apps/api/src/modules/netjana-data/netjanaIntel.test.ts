// What NetJana knows about a person must reach the lead, including on leads the team already holds.
import { describe, it, expect, vi, beforeEach } from "vitest";

const db = vi.hoisted(() => ({
    lead: { findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), count: vi.fn() },
    suppressionEntry: { findMany: vi.fn() },
    campaign: { findFirst: vi.fn(), update: vi.fn() },
    leadDataSource: { create: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ prisma: db }));

import { importNetjanaContacts, toLeadFields } from "./netjanaData";

const contact = {
    id: "7", full_name: "Asha Rao", email: "asha@example.com", company: "Example Foods", location: "Pune",
    score: 0.667, email_status: "unverified", tags: ["dealer", ""], custom: { jobtitle: "Head of Operations", branch: "West" },
};
const held = {
    id: "lead-1", fullName: "Asha Rao", email: "asha@example.com", company: "Example Foods", location: "Pune",
    jobTitle: "Head of Operations", domain: "example.com", phone: "1", linkedIn: "x", campaignId: null, enrichedData: { hunter: { a: 1 } },
};

beforeEach(() => {
    vi.clearAllMocks();
    db.suppressionEntry.findMany.mockResolvedValue([]);
    db.lead.findFirst.mockResolvedValue(null);
    db.lead.findMany.mockResolvedValue([]);
    db.lead.create.mockResolvedValue({ id: "lead-1" });
    db.leadDataSource.create.mockResolvedValue({});
});

describe("NetJana intelligence", () => {
    it("reads a title stored as jobtitle", () => {
        expect(toLeadFields(contact).jobTitle).toBe("Head of Operations");
    });

    it("keeps the location, score and extra columns on a new lead", async () => {
        await importNetjanaContacts("team-a", [contact]);
        expect(db.lead.create.mock.calls[0]![0].data.enrichedData.netjanaData).toMatchObject({
            contactId: "7", location: "Pune", score: 0.667, emailStatus: "unverified", tags: ["dealer"], details: { branch: "West" },
        });
    });

    it("adds it to a lead that has nothing else to fill, once", async () => {
        db.lead.findFirst.mockResolvedValue(held);
        expect(await importNetjanaContacts("team-a", [contact])).toMatchObject({ filled: 1, unchanged: 0 });
        const saved = db.lead.update.mock.calls[0]![0].data.enrichedData;
        expect(saved).toMatchObject({ hunter: { a: 1 }, netjanaData: { details: { branch: "West" } } });

        db.lead.update.mockClear();
        db.lead.findFirst.mockResolvedValue({ ...held, enrichedData: saved });
        expect(await importNetjanaContacts("team-a", [contact])).toMatchObject({ filled: 0, unchanged: 1 });
        expect(db.lead.update).not.toHaveBeenCalled();
    });
});
