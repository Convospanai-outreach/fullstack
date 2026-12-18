import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetCurrentContext, mockDomainSearch, mockFindAndStore, mockVerify } = vi.hoisted(() => ({
    mockGetCurrentContext: vi.fn(),
    mockDomainSearch: vi.fn(),
    mockFindAndStore: vi.fn(),
    mockVerify: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ getCurrentContext: mockGetCurrentContext }));

const { mockForbidden, mockLimit } = vi.hoisted(() => ({ mockForbidden: vi.fn(), mockLimit: vi.fn() }));
vi.mock("@/lib/permissions", () => ({ forbiddenUnlessRole: mockForbidden, TeamRole: { MEMBER: "MEMBER" } }));
vi.mock("@/lib/rateLimit", () => ({ checkRateLimit: mockLimit }));
vi.mock("../../service/hunterClient", () => ({ hunterClient: { domainSearch: mockDomainSearch } }));
vi.mock("../../service/hunterService", () => ({
    hunterService: { findAndStoreEmail: mockFindAndStore, verifyAndUpdateEmail: mockVerify },
}));

import { GET as domainSearch } from "../domain-search";
import { POST as findEmail } from "../find-email";
import { POST as verifyEmail } from "../verify-email";

const post = (body: unknown) => new Request("http://localhost/x", { method: "POST", body: JSON.stringify(body) });

describe("Hunter endpoints", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGetCurrentContext.mockResolvedValue({ userId: "user-1", teamId: "team-a" });
        mockDomainSearch.mockResolvedValue({});
        mockForbidden.mockResolvedValue(null);
        mockLimit.mockResolvedValue({ allowed: true });
    });

    const calls = [
        ["domain-search", () => domainSearch(new Request("http://localhost/x?domain=example.com"))],
        ["find-email", () => findEmail(post({ firstName: "A", lastName: "B", domain: "example.com" }))],
        ["verify-email", () => verifyEmail(post({ email: "a@example.com" }))],
    ] as const;
    const hunterCalls = () => [mockDomainSearch, mockFindAndStore, mockVerify].reduce((n, m) => n + m.mock.calls.length, 0);

    it.each(calls)("%s refuses a viewer without calling Hunter", async (_name, call) => {
        mockForbidden.mockResolvedValue(new Response(null, { status: 403 }));

        expect((await call()).status).toBe(403);
        expect(mockForbidden).toHaveBeenCalledWith("user-1", "team-a", "MEMBER");
        expect(hunterCalls()).toBe(0);
    });

    it.each(calls)("%s stops at the team's daily allowance", async (_name, call) => {
        mockLimit.mockResolvedValue({ allowed: false });

        expect((await call()).status).toBe(429);
        expect(mockLimit).toHaveBeenCalledWith("team-a", expect.objectContaining({ maxRequests: 100 }), "hunter-lookup");
        expect(hunterCalls()).toBe(0);
    });

    describe("without a session", () => {
        beforeEach(() => mockGetCurrentContext.mockResolvedValue({ userId: null, teamId: null }));

        it("domain-search does not call Hunter", async () => {
            const res = await domainSearch(new Request("http://localhost/x?domain=example.com"));
            expect(res.status).toBe(401);
            expect(mockDomainSearch).not.toHaveBeenCalled();
        });

        it("find-email does not call Hunter", async () => {
            const res = await findEmail(post({ firstName: "A", lastName: "B", domain: "example.com" }));
            expect(res.status).toBe(401);
            expect(mockFindAndStore).not.toHaveBeenCalled();
        });

        it("verify-email does not call Hunter", async () => {
            const res = await verifyEmail(post({ email: "a@example.com" }));
            expect(res.status).toBe(401);
            expect(mockVerify).not.toHaveBeenCalled();
        });
    });

    it.each([
        ["1000000", 25],
        ["-5", 1],
        ["abc", 10],
        ["12", 12],
    ])("domain-search with limit=%s asks Hunter for %i results", async (limit, expected) => {
        await domainSearch(new Request(`http://localhost/x?domain=example.com&limit=${limit}`));

        expect(mockDomainSearch).toHaveBeenCalledWith("example.com", expected);
    });
});
