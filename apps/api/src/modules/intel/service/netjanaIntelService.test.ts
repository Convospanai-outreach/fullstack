import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: { lead: { findFirst: vi.fn() } } }));
vi.mock("@/lib/queue", () => ({ JobQueue: {} }));

import { prisma } from "@/lib/db";
import { findLeadForSignal } from "./netjanaIntelService";

describe("findLeadForSignal", () => {
    it("matches the company name literally, with _ and % escaped", async () => {
        vi.mocked(prisma.lead.findFirst).mockResolvedValue({ id: "lead-1" } as never);

        await findLeadForSignal("team-a", { companyName: "A_B 100% Ltd" } as never);

        expect(prisma.lead.findFirst).toHaveBeenCalledWith({
            where: { teamId: "team-a", company: { equals: String.raw`A\_B 100\% Ltd`, mode: "insensitive" } },
        });
    });
});
