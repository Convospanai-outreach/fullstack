import { describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { GET } from "./route";

// Mock the auth context
vi.mock("@/lib/auth", () => ({
    getCurrentContextFromRequest: vi.fn().mockResolvedValue({
        userId: "user-123",
        teamId: "team-A"
    })
}));

// Mock prisma lead findUnique
const mockFindUnique = vi.fn();
const mockLastMove = vi.fn();
const mockPolicy = vi.fn();
vi.mock("@/lib/db", () => ({
    prisma: {
        lead: {
            findUnique: (...args: any[]) => mockFindUnique(...args)
        },
        leadActivity: {
            findFirst: (...args: any[]) => mockLastMove(...args)
        },
        organizationPolicy: {
            findUnique: (...args: any[]) => mockPolicy(...args)
        }
    }
}));

vi.mock("@/lib/logger", () => ({
    logger: {
        info: vi.fn(),
        error: vi.fn()
    }
}));

// Mock scoring service so we don't need real algorithms to run
vi.mock("@/modules/scoring", () => ({
    leadScoringService: {
        explainLead: vi.fn().mockResolvedValue({ finalScore: 0.3, factors: [{ name: "Email clicks", contribution: 0.3 }] })
    },
    caseStudyService: {
        retrieveRelevantCaseStudies: vi.fn().mockResolvedValue([])
    }
}));

function createRequest() {
    return new NextRequest("http://localhost:3001/api/scoring/explain/lead-123");
}

describe("GET /api/scoring/explain/[leadId]", () => {
    it("fetches lead using both leadId and teamId to prevent IDOR", async () => {
        const req = createRequest();
        
        // Mock returning null (lead not found / not in team)
        mockFindUnique.mockResolvedValueOnce(null);
        
        const response = await GET(req, { params: Promise.resolve({ leadId: "lead-123" }) });
        
        // Assert that we called Prisma with both id and teamId
        expect(mockFindUnique).toHaveBeenCalledWith(expect.objectContaining({
            where: {
                id: "lead-123",
                teamId: "team-A"
            }
        }));
        
        // Assert it returns 404 since the lead doesn't exist or isn't in their team
        expect(response.status).toBe(404);
    });

    const changedAt = new Date("2026-12-20T08:00:00Z");
    const explain = async () => {
        mockFindUnique.mockResolvedValueOnce({ id: "lead-123", teamId: "team-A", pipelineState: "WARM" });
        return (await (await GET(createRequest(), { params: Promise.resolve({ leadId: "lead-123" }) })).json()).data;
    };

    it.each([[false, 90], [true, 45]])("answers with the points of the score in use (stage rules on: %s)", async (usesStageRules, points) => {
        // A company signal writes only intentScore while the rules are off.
        mockPolicy.mockResolvedValueOnce({ usesStageRules });
        mockFindUnique.mockResolvedValueOnce({ id: "lead-123", teamId: "team-A", pipelineState: "HOT", intentScore: 0.9, leadScore: 45 });
        const response = await GET(createRequest(), { params: Promise.resolve({ leadId: "lead-123" }) });
        expect((await response.json()).data).toMatchObject({ points });
    });

    it("answers with the factors and why the lead is in its stage", async () => {
        mockLastMove.mockResolvedValueOnce({ createdAt: changedAt, metadata: { from: "COLD", to: "WARM", cause: "POINTS", why: "30 points" } });

        expect(await explain()).toMatchObject({
            factors: [{ name: "Email clicks", contribution: 0.3 }],
            stage: { current: "WARM", changedAt: changedAt.toISOString(), cause: "POINTS", why: "30 points" },
        });
    });

    it("gives no reason when the log does not explain the stage the lead is in", async () => {
        mockLastMove.mockResolvedValueOnce(null);
        expect((await explain()).stage).toBeNull();
        mockLastMove.mockResolvedValueOnce({ createdAt: changedAt, metadata: { from: "WARM", to: "HOT", cause: "POINTS", why: "60 points" } });
        expect((await explain()).stage).toBeNull();
    });
});
