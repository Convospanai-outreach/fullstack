import { beforeEach, describe, expect, it, vi } from "vitest";

const { prisma, classify } = vi.hoisted(() => ({
    prisma: { email: { findMany: vi.fn() }, emailEvent: { findMany: vi.fn() } },
    classify: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma }));
vi.mock("@/modules/email-campaigner/service/resendFeedback", async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    classifyRecipientProvider: classify,
}));

import { measurements } from "./mailboxReputation";

const mailbox = { id: "mailbox-1", teamId: "team-1", email: "sender@example.test" } as Parameters<typeof measurements>[1];
const sent = (id: string, lead: { email: string } | null) => ({
    id, trackingId: "tracking-" + id, status: "sent", createdAt: new Date(), mailboxId: "mailbox-1",
    openedAt: null, clickedAt: null, bouncedAt: null, repliedAt: null,
    mailbox: { email: "sender@example.test" }, lead, events: [],
});

beforeEach(() => {
    vi.clearAllMocks();
    prisma.emailEvent.findMany.mockResolvedValue([]);
});

describe("mailbox reputation measurements", () => {
    it("counts a deleted lead's email under the provider of the address it was sent to", async () => {
        prisma.email.findMany.mockResolvedValue([sent("1", null)]);
        prisma.emailEvent.findMany.mockResolvedValue([{ providerMessageId: "tracking-1", payload: { recipient: "gone@gmail.com" } }]);
        classify.mockImplementation(async (address?: string) => address?.endsWith("@gmail.com") ? "gmail" : "unknown");

        const result = await measurements("team-1", mailbox, new Date(), false);

        expect(result.providerCounts).toEqual({ gmail: expect.objectContaining({ sent: 1 }) });
        expect(prisma.emailEvent.findMany).toHaveBeenCalledWith(expect.objectContaining({
            where: { teamId: "team-1", provider: "UNSUBSCRIBE_LINK", type: "UNSUBSCRIBE_TOKEN", providerMessageId: { in: ["tracking-1"] } },
        }));
    });

    it("starts recipient lookups together instead of one after another", async () => {
        prisma.email.findMany.mockResolvedValue([sent("1", { email: "a@one.test" }), sent("2", { email: "b@two.test" })]);
        const waiting: (() => void)[] = [];
        classify.mockImplementation(() => new Promise((resolve) => waiting.push(() => resolve("unknown"))));

        const running = measurements("team-1", mailbox, new Date(), false);
        await vi.waitFor(() => expect(classify).toHaveBeenCalled());
        const startedBeforeAnyAnswer = classify.mock.calls.length;
        classify.mockResolvedValue("unknown");
        waiting.forEach((release) => release());
        await running;

        expect(startedBeforeAnyAnswer).toBe(2);
    });
});
