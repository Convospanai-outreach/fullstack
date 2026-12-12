// Review findings on the NetJana import: partial re-sends, malformed rows, shared mailboxes, rescoring.
import { describe, it, expect, vi, beforeEach } from "vitest";

const db = vi.hoisted(() => ({
    lead: { findFirst: vi.fn(), findMany: vi.fn(), create: vi.fn(), update: vi.fn(), count: vi.fn() },
    suppressionEntry: { findMany: vi.fn() },
    campaign: { findFirst: vi.fn(), update: vi.fn() },
    leadDataSource: { create: vi.fn() },
}));
vi.mock("@/lib/db", () => ({ prisma: db }));
const rescore = vi.hoisted(() => vi.fn());
vi.mock("@/modules/icp-builder/service/icpFit", async (importOriginal) => ({
    ...(await importOriginal<typeof import("@/modules/icp-builder/service/icpFit")>()),
    rescoreIcpLeads: rescore,
}));

import { importNetjanaContacts, toLeadFields, type NetjanaContact } from "./netjanaData";

const contact = { id: "7", full_name: "Asha Rao", email: "asha@example.com" };

beforeEach(() => {
    vi.clearAllMocks();
    db.suppressionEntry.findMany.mockResolvedValue([]);
    db.lead.findFirst.mockResolvedValue(null);
    db.lead.findMany.mockResolvedValue([]);
    db.lead.create.mockResolvedValue({ id: "lead-1" });
    db.leadDataSource.create.mockResolvedValue({});
});

describe("NetJana import review findings", () => {
    it("keeps columns that a later, narrower file does not carry", async () => {
        db.lead.findFirst.mockResolvedValue({ id: "lead-1", ...toLeadFields(contact), enrichedData: { netjanaData: { details: { branch: "West", tier: "A" } } } });
        await importNetjanaContacts("team-a", [{ ...contact, custom: { tier: "B" } }]);
        expect(db.lead.update.mock.calls[0]![0].data.enrichedData.netjanaData.details).toEqual({ branch: "West", tier: "B" });
    });

    it("ignores fields of the wrong shape and still imports the row", async () => {
        const bad = { ...contact, tags: "dealer", custom: "oops" } as unknown as NetjanaContact;
        await expect(importNetjanaContacts("team-a", [bad])).resolves.toMatchObject({ created: 1 });
        const saved = db.lead.create.mock.calls[0]![0].data.enrichedData.netjanaData;
        expect(saved).not.toHaveProperty("details");
        expect(saved).not.toHaveProperty("tags");
    });

    it("does not take a shared mailbox's domain as the company website", () => {
        expect(toLeadFields({ email: "asha@gmail.com" }).domain).toBeUndefined();
        expect(toLeadFields({ email: "asha@yahoo.co.in" }).domain).toBeUndefined();
        expect(toLeadFields({ email: "asha@example.com" }).domain).toBe("example.com");
    });

    it("rescores each changed lead against its own campaign's ICP, with no campaign in the request", async () => {
        db.lead.findMany.mockResolvedValue([{ id: "lead-1", campaign: { icpId: "icp-9" } }]);
        await importNetjanaContacts("team-a", [contact]);
        expect(db.lead.findMany.mock.calls[0]![0].where).toMatchObject({ teamId: "team-a", id: { in: ["lead-1"] } });
        expect(rescore).toHaveBeenCalledWith("team-a", "icp-9", ["lead-1"]);
    });

    it("keeps saved tags when a later file brings none usable", async () => {
        db.lead.findFirst.mockResolvedValue({ id: "lead-1", ...toLeadFields(contact), enrichedData: { netjanaData: { tags: ["dealer"] } } });
        await importNetjanaContacts("team-a", [{ ...contact, tags: ["  "] }]);
        for (const call of db.lead.update.mock.calls) expect(call[0].data.enrichedData.netjanaData.tags).toEqual(["dealer"]);
    });

    it("rescores an unchanged lead, so a retry after a failed rescore catches up", async () => {
        db.lead.findFirst.mockResolvedValue({ id: "lead-1", ...toLeadFields(contact), enrichedData: { netjanaData: { contactId: "7" } } });
        db.lead.findMany.mockResolvedValue([{ id: "lead-1", campaign: { icpId: "icp-9" } }]);
        await expect(importNetjanaContacts("team-a", [contact])).resolves.toMatchObject({ unchanged: 1 });
        expect(rescore).toHaveBeenCalledWith("team-a", "icp-9", ["lead-1"]);
    });
});
