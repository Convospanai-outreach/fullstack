import { beforeEach, describe, expect, it, vi } from "vitest";
import { leadTableWithDeletes, pairedLeads } from "@/lib/__tests__/leadTableWithDeletes";

const { mockGetCurrentContext, mockAuthorizeRole, mockPrisma } = vi.hoisted(() => ({
    mockGetCurrentContext: vi.fn(),
    mockAuthorizeRole: vi.fn(),
    mockPrisma: {
        lead: { findMany: vi.fn() },
    },
}));

vi.mock("@/lib/auth", () => ({ getCurrentContext: mockGetCurrentContext }));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/permissions", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/lib/permissions")>();
    return { ...actual, authorizeRole: mockAuthorizeRole };
});

function lead(id: string, over: Record<string, unknown> = {}) {
    return {
        id,
        fullName: "Jane",
        company: "Acme",
        jobTitle: "VP",
        location: "NYC",
        email: "j@a.com",
        linkedIn: "in/jane",
        status: "NEW",
        createdAt: new Date("2026-01-01T00:00:00.000Z"),
        ...over,
    };
}

const request = (query = "") => new Request(`http://localhost/leads/export${query}`);

describe("GET /api/leads/export", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it("rejects an unauthenticated caller instead of dumping every lead in the database", async () => {
        mockGetCurrentContext.mockResolvedValue({ userId: null, teamId: null });
        const { GET } = await import("./route");

        const response = await GET(request());

        expect(response.status).toBe(401);
        expect(mockPrisma.lead.findMany).not.toHaveBeenCalled();
    });

    it("propagates the 403 from a caller lacking MEMBER role instead of exporting", async () => {
        mockGetCurrentContext.mockResolvedValue({ userId: "user-1", teamId: "team-1" });
        const { APIError } = await import("@/lib/apiResponse");
        mockAuthorizeRole.mockRejectedValue(new APIError("Insufficient permissions", 403));
        const { GET } = await import("./route");

        const response = await GET(request());

        expect(response.status).toBe(403);
        expect(mockPrisma.lead.findMany).not.toHaveBeenCalled();
    });

    it("streams a bounded, team-scoped CSV (marker header + take, not an unbounded findMany)", async () => {
        mockGetCurrentContext.mockResolvedValue({ userId: "user-1", teamId: "team-1" });
        mockAuthorizeRole.mockResolvedValue(undefined);
        mockPrisma.lead.findMany.mockResolvedValue([lead("l1"), lead("l2", { email: "b@a.com" })]);
        const { GET } = await import("./route");

        const response = await GET(request());
        const text = await response.text(); // drain the stream

        expect(response.headers.get("x-stream-body")).toBe("1");
        expect(response.headers.get("content-type")).toContain("text/csv");

        // The query is bounded (take) and scoped to the team, not a bare findMany.
        expect(mockPrisma.lead.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
                where: { teamId: "team-1" },
                take: 1000,
                orderBy: [{ createdAt: "desc" }, { id: "desc" }],
            })
        );
        // The first page starts from the newest lead.
        expect(mockPrisma.lead.findMany.mock.calls[0][0].where).toEqual({ teamId: "team-1" });

        const lines = text.split("\n");
        expect(lines[0]).toBe("ID,Full Name,Company,Job Title,Location,Email,LinkedIn,Status,Created At");
        expect(lines).toHaveLength(3);
        expect(lines[1]).toContain('"l1"');
        expect(lines[1]).toContain('"j@a.com"');
        expect(lines[2]).toContain('"b@a.com"');
    });

    it("surfaces a mid-stream DB failure instead of finishing with a silent, truncated 200 body", async () => {
        mockGetCurrentContext.mockResolvedValue({ userId: "user-1", teamId: "team-1" });
        mockAuthorizeRole.mockResolvedValue(undefined);
        mockPrisma.lead.findMany.mockRejectedValue(new Error("db exploded mid-export"));
        const { GET } = await import("./route");

        const response = await GET(request());
        // Headers/200 are already sent, so the failure shows up as the stream
        // erroring while the client reads it - not as a clean, complete file.
        await expect(response.text()).rejects.toThrow("db exploded mid-export");
    });

    it("continues from the last lead when a full batch comes back, keeping the team and ids filters", async () => {
        mockGetCurrentContext.mockResolvedValue({ userId: "user-1", teamId: "team-1" });
        mockAuthorizeRole.mockResolvedValue(undefined);
        const fullBatch = Array.from({ length: 1000 }, (_, i) => lead(`l${i}`));
        mockPrisma.lead.findMany.mockResolvedValueOnce(fullBatch).mockResolvedValueOnce([]);
        const { GET } = await import("./route");

        const response = await GET(request("?ids=l0,l999"));
        await response.text(); // drain

        expect(mockPrisma.lead.findMany).toHaveBeenCalledTimes(2);
        const next = mockPrisma.lead.findMany.mock.calls[1][0];
        const createdAt = new Date("2026-01-01T00:00:00.000Z");
        expect(next.where).toEqual({
            teamId: "team-1",
            id: { in: ["l0", "l999"] },
            OR: [{ createdAt: { lt: createdAt } }, { createdAt, id: { lt: "l999" } }],
        });
        expect(next).not.toHaveProperty("cursor");
        expect(next).not.toHaveProperty("skip");
    });

    it.each([
        ["every lead", false],
        ["only the selected leads", true],
    ])("exports %s when the last lead of a batch is deleted before the next one is read", async (_case, selected) => {
        mockGetCurrentContext.mockResolvedValue({ userId: "user-1", teamId: "team-1" });
        mockAuthorizeRole.mockResolvedValue(undefined);
        const leads = pairedLeads(lead("", { teamId: "team-1" }));
        const others = [lead("other-team", { teamId: "team-2" }), ...(selected ? [lead("not-selected", { teamId: "team-1" })] : [])];
        mockPrisma.lead.findMany.mockImplementation(leadTableWithDeletes([...leads, ...others]));
        const newestFirst = leads.map((row) => row.id).reverse();
        const { GET } = await import("./route");

        const text = await (await GET(request(selected ? `?ids=${newestFirst.join(",")}` : ""))).text();

        expect(text.split("\n").slice(1).map((line) => line.split(",")[0])).toEqual(newestFirst.map((id) => `"${id}"`));
    });

    it("neutralizes formula-triggering cells so a spreadsheet treats them as text (roadmap 3.5 / S-14)", async () => {
        mockGetCurrentContext.mockResolvedValue({ userId: "user-1", teamId: "team-1" });
        mockAuthorizeRole.mockResolvedValue(undefined);
        mockPrisma.lead.findMany.mockResolvedValue([
            lead("l1", {
                fullName: '=HYPERLINK("http://evil.test","x")',
                company: "+1+1",
                jobTitle: "-2+3",
                location: "@SUM(A1)",
                linkedIn: "\t=1",
                status: "\r=1",
            }),
        ]);
        const { GET } = await import("./route");

        const text = await (await GET(request())).text();
        const row = text.split("\n")[1];

        expect(row).toContain(`"'=HYPERLINK(""http://evil.test"",""x"")"`);
        expect(row).toContain(`"'+1+1"`);
        expect(row).toContain(`"'-2+3"`);
        expect(row).toContain(`"'@SUM(A1)"`);
        expect(row).toContain(`"'\t=1"`);
        expect(row).toContain(`"'\r=1"`);
        // Ordinary values are untouched.
        expect(row).toContain(`"j@a.com"`);
    });

    it.each([
        ["only the selected leads", "?ids=l2,l5", ["l2", "l5"]],
        ["nothing for an empty selection, not every lead", "?ids=", []],
    ])("exports %s, inside the caller's team", async (_case, query, ids) => {
        mockGetCurrentContext.mockResolvedValue({ userId: "user-1", teamId: "team-1" });
        mockAuthorizeRole.mockResolvedValue(undefined);
        mockPrisma.lead.findMany.mockResolvedValue([]);
        const { GET } = await import("./route");

        await (await GET(request(query))).text();

        expect(mockPrisma.lead.findMany.mock.calls[0][0].where).toEqual({ teamId: "team-1", id: { in: ids } });
    });
});
