import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
    lead: { findMany: vi.fn(), findFirst: vi.fn(), update: vi.fn() },
    suppressionEntry: { findFirst: vi.fn() },
    leadDataSource: { create: vi.fn() },
}));
const credits = vi.hoisted(() => ({ deductCredits: vi.fn(), refundCredits: vi.fn() }));
const find = vi.hoisted(() => vi.fn());
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/credits", () => credits);
vi.mock("@/modules/hunter-email-finder/service/hunterService", () => ({ HunterService: { find } }));

import { findMissingEmails } from "./findEmails";

const lead = { id: "l1", fullName: "Asha Rao", company: "Example", domain: "example.com", linkedIn: null, enrichedData: null };

beforeEach(() => {
    vi.resetAllMocks();
    vi.stubEnv("HUNTER_API_KEY", "test-key");
    db.lead.findMany.mockResolvedValue([lead]);
    db.lead.findFirst.mockResolvedValue(null);
    db.suppressionEntry.findFirst.mockResolvedValue(null);
    db.leadDataSource.create.mockResolvedValue({});
    credits.deductCredits.mockResolvedValue(true);
});
afterEach(() => vi.unstubAllEnvs());

describe("findMissingEmails", () => {
    it("keeps the credit only when an email is saved", async () => {
        find.mockResolvedValue({ email: "Asha@Example.com", score: 90 });
        await expect(findMissingEmails("t")).resolves.toMatchObject({ found: 1, creditsUsed: 1, remaining: 0 });
        expect(db.lead.update.mock.calls[0]![0].data.email).toBe("asha@example.com");
        expect(credits.refundCredits).not.toHaveBeenCalled();
    });

    it.each([
        ["nothing is found", () => find.mockResolvedValue({ email: null }), "notFound"],
        ["Hunter fails", () => find.mockRejectedValue(new Error("down")), "failed"],
        ["the address is on do-not-contact", () => { find.mockResolvedValue({ email: "a@example.com" }); db.suppressionEntry.findFirst.mockResolvedValue({ id: "s" }); }, "doNotContact"],
        ["another lead already has it", () => { find.mockResolvedValue({ email: "a@example.com" }); db.lead.findFirst.mockResolvedValue({ id: "l2" }); }, "alreadyHeld"],
    ])("gives the credit back when %s", async (_what, arrange, counted) => {
        arrange();
        await expect(findMissingEmails("t")).resolves.toMatchObject({ [counted]: 1, creditsUsed: 0 });
        expect(credits.refundCredits).toHaveBeenCalledTimes(1);
    });

    it("matches do-not-contact entries whatever their case", async () => {
        find.mockResolvedValue({ email: "A@Example.com" });
        await findMissingEmails("t");
        expect(db.suppressionEntry.findFirst.mock.calls[0]![0].where.email).toEqual({ equals: "a@example.com", mode: "insensitive" });
    });

    it("looks nothing up without a credit", async () => {
        credits.deductCredits.mockResolvedValue(false);
        await expect(findMissingEmails("t")).resolves.toMatchObject({ outOfCredits: true, remaining: 1 });
        expect(find).not.toHaveBeenCalled();
    });

    it("charges and marks nothing when Hunter is not set up", async () => {
        vi.stubEnv("HUNTER_API_KEY", "");
        vi.stubEnv("HUNTER_IO_API_KEY", "");
        await expect(findMissingEmails("t")).rejects.toThrow("not set up");
        expect(credits.deductCredits).not.toHaveBeenCalled();
    });
});
