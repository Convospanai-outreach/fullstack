import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetCurrentContext, mockDomainSearch, mockFindAndStore, mockVerify } = vi.hoisted(() => ({
    mockGetCurrentContext: vi.fn(),
    mockDomainSearch: vi.fn(),
    mockFindAndStore: vi.fn(),
    mockVerify: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ getCurrentContext: mockGetCurrentContext }));

// The real role check runs; only the membership row it reads is faked.
const { mockMembership, mockLimit } = vi.hoisted(() => ({ mockMembership: vi.fn(), mockLimit: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { teamMember: { findFirst: mockMembership } } }));
vi.mock("@/lib/authzDenied", () => ({ logAuthzDenied: vi.fn() }));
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
        mockMembership.mockResolvedValue({ role: "member" });
        mockLimit.mockResolvedValue({ allowed: true });
    });

    const calls = [
        ["domain-search", () => domainSearch(new Request("http://localhost/x?domain=example.com"))],
        ["find-email", () => findEmail(post({ firstName: "A", lastName: "B", domain: "example.com" }))],
        ["verify-email", () => verifyEmail(post({ email: "a@example.com" }))],
    ] as const;
    const hunterCalls = () => [mockDomainSearch, mockFindAndStore, mockVerify].reduce((n, m) => n + m.mock.calls.length, 0);

    it.each(calls)("%s refuses a viewer without calling Hunter", async (_name, call) => {
        mockMembership.mockResolvedValue({ role: "viewer" });

        expect((await call()).status).toBe(403);
        expect(hunterCalls()).toBe(0);
    });

    it.each(["member", "admin", "owner"])("lets the %s role look up", async (role) => {
        mockMembership.mockResolvedValue({ role });

        expect((await calls[1][1]()).status).toBe(200);
    });

    it("does not spend the allowance on a request it rejects", async () => {
        const bad = [domainSearch(new Request("http://localhost/x")), findEmail(post({})), verifyEmail(post({}))];

        expect((await Promise.all(bad)).map((r) => r.status)).toEqual([400, 400, 400]);
        expect(mockLimit).not.toHaveBeenCalled();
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
