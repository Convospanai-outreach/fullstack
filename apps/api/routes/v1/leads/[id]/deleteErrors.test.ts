import { describe, expect, it, vi } from "vitest";

const { mockDelete } = vi.hoisted(() => ({ mockDelete: vi.fn() }));

vi.mock("@/lib/db", () => ({ prisma: {} }));
vi.mock("@/lib/apiAuth", () => ({ authorizeApiKey: async () => ({ ok: true, context: { teamId: "team-1" } }) }));
vi.mock("@/lib/apiRateLimit", () => ({ checkApiRateLimit: async () => ({ success: true }) }));
vi.mock("@/lib/crm/deleteLeads", () => ({ deleteLeads: mockDelete, LeadDeleteBlockedError: class extends Error {} }));

import { DELETE } from "./route";

describe("DELETE /v1/leads/[id] when the delete fails", () => {
    it("answers 500 without the database message", async () => {
        mockDelete.mockRejectedValue(new Error("Can't reach database server at db.example.com"));

        const res = await DELETE(new Request("http://localhost/v1/leads/lead-1", { method: "DELETE" }) as any, { params: Promise.resolve({ id: "lead-1" }) });

        expect(res.status).toBe(500);
        expect(JSON.stringify(await res.json())).not.toContain("db.example.com");
    });
});
