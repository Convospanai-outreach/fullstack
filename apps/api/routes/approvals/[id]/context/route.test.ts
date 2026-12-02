import { beforeEach, describe, expect, it, vi } from "vitest";

const h = vi.hoisted(() => ({
    ctx: vi.fn(),
    allowed: vi.fn(),
    build: vi.fn(),
    summarize: vi.fn(),
    lookUp: vi.fn(),
    approval: vi.fn(),
    lead: vi.fn(),
}));

vi.mock("@/lib/auth", () => ({ getCurrentContextFromRequest: h.ctx }));
vi.mock("@/lib/permissions", () => ({ checkTeamPermission: h.allowed, TeamRole: { MEMBER: "member" } }));
vi.mock("@/lib/db", () => ({ prisma: { approvalRequest: { findFirst: h.approval }, lead: { findFirst: h.lead } } }));
vi.mock("@/modules/governance/approvalContext", async (actual) => ({
    approvalLeadId: ((await actual()) as any).approvalLeadId,
    buildApprovalContext: h.build,
    summarizeApprovalContext: h.summarize,
}));
vi.mock("@/modules/crystal-knows/service/leadPersonality", () => ({ lookUpLeadPersonality: h.lookUp }));

import { GET } from "./route";
import { POST as summary } from "./summary/route";
import { POST as personality } from "./personality/route";

const req = () => new Request("http://localhost/approvals/ap-1/context", { method: "POST" }) as never;
const params = { params: Promise.resolve({ id: "ap-1" }) };

beforeEach(() => {
    vi.clearAllMocks();
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    h.ctx.mockResolvedValue({ userId: "user-1", teamId: "team-a" });
    h.allowed.mockResolvedValue(true);
    h.build.mockResolvedValue({ lead: { id: "lead-a" } });
    h.summarize.mockResolvedValue({ text: "- Asked for pricing.", at: new Date(0) });
    h.approval.mockResolvedValue({ actionType: "MESSAGE_SEND", entityId: "lead-a:EMAIL", payload: { leadId: "lead-a" } });
    h.lead.mockResolvedValue({ id: "lead-a", fullName: "Priya Nair", email: "p@example.com", linkedIn: null, jobTitle: "COO", company: "Fieldstone" });
    h.lookUp.mockResolvedValue({ state: "found", profile: { id: "cp-1" } });
});

describe("reading the capsule", () => {
    it("needs a sign-in, and reads within the signed-in team", async () => {
        h.ctx.mockResolvedValue({});
        expect((await GET(req(), params)).status).toBe(401);
        h.ctx.mockResolvedValue({ userId: "user-1", teamId: "team-a" });
        expect((await GET(req(), params)).status).toBe(200);
        expect(h.build).toHaveBeenCalledWith("ap-1", "team-a");
    });

    it("answers 404 when there is no capsule", async () => {
        h.build.mockResolvedValue(null);
        expect((await GET(req(), params)).status).toBe(404);
    });
});

describe.each([
    ["summary", summary, () => h.summarize],
    ["personality", personality, () => h.lookUp],
])("the paid %s button", (_name, post, work) => {
    it("needs a sign-in and at least MEMBER, and spends nothing otherwise", async () => {
        h.ctx.mockResolvedValue({});
        expect((await post(req(), params)).status).toBe(401);
        h.ctx.mockResolvedValue({ userId: "user-1", teamId: "team-a" });
        h.allowed.mockResolvedValue(false);
        expect((await post(req(), params)).status).toBe(403);
        expect(h.allowed).toHaveBeenCalledWith("user-1", "team-a", "member");
        expect(work()).not.toHaveBeenCalled();
    });
});

describe("summary", () => {
    it("returns the summary, and says plainly when credits run out", async () => {
        expect(await (await summary(req(), params)).json()).toEqual({ text: "- Asked for pricing.", at: new Date(0).toISOString() });
        expect(h.summarize).toHaveBeenCalledWith("ap-1", "team-a", "user-1");
        h.summarize.mockRejectedValue(new Error("Insufficient credits for AI generation."));
        expect((await summary(req(), params)).status).toBe(402);
        h.summarize.mockRejectedValue(new Error("provider down"));
        expect((await summary(req(), params)).status).toBe(502);
        h.summarize.mockResolvedValue(null);
        expect((await summary(req(), params)).status).toBe(404);
    });
});

describe("personality", () => {
    it("looks up the approval's lead inside the team, by its own details", async () => {
        expect(await (await personality(req(), params)).json()).toEqual({ state: "found" });
        expect(h.approval.mock.calls[0]![0].where).toEqual({ id: "ap-1", teamId: "team-a" });
        expect(h.lead.mock.calls[0]![0].where).toEqual({ id: "lead-a", teamId: "team-a" });
        expect(h.lookUp).toHaveBeenCalledWith("team-a", "lead-a", { full_name: "Priya Nair", email: "p@example.com", linkedin_url: undefined, job_title: "COO", company_name: "Fieldstone" });
    });

    it.each<[string, () => void, number]>([
        ["another team's approval", () => h.approval.mockResolvedValue(null), 404],
        ["a lead outside the team", () => h.lead.mockResolvedValue(null), 404],
        ["a campaign start", () => h.approval.mockResolvedValue({ actionType: "CAMPAIGN_START", entityId: "c", payload: { leadId: "lead-a" } }), 404],
        ["a lead with nothing to look up", () => h.lead.mockResolvedValue({ id: "lead-a", fullName: null, email: null, linkedIn: null }), 422],
    ])("refuses %s without calling Crystal", async (_name, arrange, status) => {
        arrange();
        expect((await personality(req(), params)).status).toBe(status);
        expect(h.lookUp).not.toHaveBeenCalled();
    });

    it.each<[any, number, unknown]>([
        [{ state: "not_found" }, 200, { state: "not_found" }],
        [{ state: "pending", jobId: "j" }, 202, { state: "pending" }],
        [{ state: "not_configured" }, 422, { error: "Connect a Crystal Knows API key in Settings first." }],
        [{ state: "error", error: "secret detail" }, 502, { error: "Crystal could not be reached. Try again shortly." }],
    ])("answers %o with %i", async (result, status, body) => {
        h.lookUp.mockResolvedValue(result);
        const res = await personality(req(), params);
        expect(res.status).toBe(status);
        expect(await res.json()).toEqual(body);
    });
});
