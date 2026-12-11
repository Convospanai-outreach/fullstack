import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetContext, mockAuthorizeRole, mockSetPageDomain } = vi.hoisted(() => ({
    mockGetContext: vi.fn(),
    mockAuthorizeRole: vi.fn(),
    mockSetPageDomain: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ getCurrentContextFromRequest: mockGetContext }));
vi.mock("@/lib/permissions", () => ({ authorizeRole: mockAuthorizeRole, TeamRole: { VIEWER: "VIEWER", MEMBER: "MEMBER" } }));
vi.mock("../service", () => ({ landingAgentService: { setPageDomain: mockSetPageDomain } }));
vi.mock("../service/imageGenerationService", () => ({ isLandingImageStorageConfigured: vi.fn(), putLandingImage: vi.fn() }));
vi.mock("../rendering", () => ({ sanitizeRenderedJsonHtml: vi.fn() }));
vi.mock("@/lib/apiRateLimit", () => ({ checkApiRateLimit: vi.fn(), rateLimitResponse: vi.fn() }));

import { patchPageDomain } from "./handlers";
import { APIError } from "@/lib/apiResponse";

const PARAMS = { params: Promise.resolve({ id: "campaign-1", pageId: "page-1" }) };

function request(body: unknown): Request {
    return new Request("https://app.example/api/landing-agent/campaigns/campaign-1/pages/page-1/domain", {
        method: "PATCH",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
    });
}

describe("PATCH /landing-agent/campaigns/:id/pages/:pageId/domain", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGetContext.mockResolvedValue({ userId: "user-1", teamId: "team-1" });
        mockAuthorizeRole.mockResolvedValue(undefined);
        mockSetPageDomain.mockResolvedValue({ id: "page-1", domain: "offers.acme.com" });
    });

    it("answers 404 for a page that is not in the campaign", async () => {
        mockSetPageDomain.mockRejectedValue(new APIError("Landing page not found", 404, "NOT_FOUND"));

        const res = await patchPageDomain(request({ domain: null }), PARAMS);

        expect(res.status).toBe(404);
    });

    it("requires a signed-in user with a team", async () => {
        mockGetContext.mockResolvedValue({});

        const res = await patchPageDomain(request({ domain: "offers.acme.com" }), PARAMS);

        expect(res.status).toBe(401);
        expect(mockSetPageDomain).not.toHaveBeenCalled();
    });

    it("requires at least member access to the team", async () => {
        mockAuthorizeRole.mockRejectedValue(new APIError("Forbidden", 403, "FORBIDDEN"));

        const res = await patchPageDomain(request({ domain: "offers.acme.com" }), PARAMS);

        expect(res.status).toBe(403);
        expect(mockAuthorizeRole).toHaveBeenCalledWith("user-1", "team-1", "MEMBER");
        expect(mockSetPageDomain).not.toHaveBeenCalled();
    });

    it("refuses a body without a domain before the service is called", async () => {
        const res = await patchPageDomain(request({}), PARAMS);

        expect(res.status).toBe(400);
        expect(mockSetPageDomain).not.toHaveBeenCalled();
    });

    it("uses the team from the session, never a team id sent in the body", async () => {
        const res = await patchPageDomain(request({ domain: "Offers.Acme.com", teamId: "other-team" }), PARAMS);

        expect(res.status).toBe(200);
        expect(mockSetPageDomain).toHaveBeenCalledWith({ teamId: "team-1", campaignId: "campaign-1", pageId: "page-1", domain: "offers.acme.com" });
    });

    it("passes null through to clear the choice", async () => {
        await patchPageDomain(request({ domain: null }), PARAMS);

        expect(mockSetPageDomain).toHaveBeenCalledWith(expect.objectContaining({ domain: null }));
    });
});
