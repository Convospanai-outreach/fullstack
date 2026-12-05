import { beforeEach, describe, expect, it, vi } from "vitest";

const { upsert } = vi.hoisted(() => ({ upsert: vi.fn() }));

vi.mock("@/lib/auth", () => ({ getCurrentContext: vi.fn(async () => ({ teamId: "team-a", userId: "user-1" })) }));
vi.mock("@/lib/permissions", () => ({ authorizeRole: vi.fn(), TeamRole: { MEMBER: "MEMBER" } }));
vi.mock("@/lib/middleware/MarketRoutingMiddleware", () => ({ MarketRoutingMiddleware: { getContext: () => ({ region: "GLOBAL", country: "US" }) } }));
vi.mock("@/services/LeadService", () => ({ LeadService: { upsert } }));
vi.mock("@/modules/audit/auditService", () => ({ AuditService: { log: vi.fn() } }));

import { POST } from "./route";

const request = (body: unknown) => new Request("http://localhost/leads", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
}) as any;

describe("POST /leads", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        upsert.mockResolvedValue({ id: "lead-1" });
    });

    it("passes on only the fields the caller sent, not the schema defaults", async () => {
        await POST(request({ email: "a@acme.example", company: "" }));

        const data = upsert.mock.calls[0]![2];
        expect(data.email).toBe("a@acme.example");
        for (const field of ["status", "pipelineState", "value", "company"]) expect(data).not.toHaveProperty(field);
    });

    it("treats a whitespace-only field as not sent", async () => {
        await POST(request({ email: "a@acme.example", company: "   ", linkedIn: " " }));

        const data = upsert.mock.calls[0]![2];
        for (const field of ["company", "linkedIn"]) expect(data).not.toHaveProperty(field);
    });

    it("passes on a status, stage and value the caller does send", async () => {
        await POST(request({ email: "a@acme.example", status: "CONTACTED", pipelineState: "WARM", value: 10 }));

        expect(upsert.mock.calls[0]![2]).toMatchObject({ status: "CONTACTED", pipelineState: "WARM", value: 10 });
    });
});
