import { beforeEach, describe, expect, it, vi } from "vitest";

const { findMany } = vi.hoisted(() => ({ findMany: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { message: { findMany } } }));

import { loadLeadConversation } from "../leadConversation";

const at = (day: string) => new Date(`2026-11-${day}T09:00:00Z`);

describe("loadLeadConversation", () => {
    beforeEach(() => vi.clearAllMocks());

    it("reads only sent and received LinkedIn and email messages for the one lead, newest six", async () => {
        findMany.mockResolvedValue([]);

        expect(await loadLeadConversation("lead-1")).toBe("");
        expect(findMany).toHaveBeenCalledWith({
            where: { leadId: "lead-1", platform: { in: ["LINKEDIN", "EMAIL"] }, status: { in: ["sent", "received"] } },
            orderBy: { createdAt: "desc" },
            take: 6,
            select: { direction: true, platform: true, content: true, createdAt: true },
        });
    });

    it("lists them oldest first with date, channel and direction, as plain text", async () => {
        findMany.mockResolvedValue([
            { direction: "INBOUND", platform: "EMAIL", content: "<div>Thanks,\n\n<b>not now</b></div>", createdAt: at("20") },
            { direction: "OUTBOUND", platform: "LINKEDIN", content: "Hi Jane", createdAt: at("10") },
        ]);

        expect(await loadLeadConversation("lead-1")).toBe(
            "[2026-11-10 LinkedIn, from us] Hi Jane\n[2026-11-20 Email, from them] Thanks, not now",
        );
    });

    it("shortens a long message and leaves out an empty one", async () => {
        findMany.mockResolvedValue([
            { direction: "INBOUND", platform: "EMAIL", content: "x".repeat(2000), createdAt: at("20") },
            { direction: "INBOUND", platform: "LINKEDIN", content: "<br>", createdAt: at("15") },
        ]);

        const text = await loadLeadConversation("lead-1");

        expect(text.split("\n")).toHaveLength(1);
        expect(text.length).toBeLessThan(540);
        expect(text.endsWith("…")).toBe(true);
    });
});
