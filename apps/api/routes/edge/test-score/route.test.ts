import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockCtx, mockNode, mockCall } = vi.hoisted(() => ({ mockCtx: vi.fn(), mockNode: vi.fn(), mockCall: vi.fn() }));
vi.mock("@/lib/auth", () => ({ getCurrentContext: mockCtx }));
vi.mock("@/lib/edgeNode", () => ({ getTeamEdgeNode: mockNode, callEdgeNode: mockCall }));

import { POST } from "./route";

beforeEach(() => {
    vi.resetAllMocks();
    mockCtx.mockResolvedValue({ teamId: "t1" });
    mockNode.mockResolvedValue({ baseUrl: "https://edge.test", apiKey: "k" });
});

describe("POST /edge/test-score", () => {
    it("rejects callers without a team", async () => {
        mockCtx.mockResolvedValue({});
        expect((await POST()).status).toBe(401);
    });

    it("sends only the fixed sample text, to the team's own node", async () => {
        mockCall.mockResolvedValue({ score: 72 });
        const res = await POST();
        expect((await res.json()).data.score).toBe(72);
        expect(mockNode).toHaveBeenCalledWith("t1");
        expect(mockCall.mock.calls[0]!.slice(1)).toEqual(["/v1/score_intent", { body: { text: "They asked for pricing and a demo this week." }, timeoutMs: 8000 }]);
    });

    it("calls nothing when the team has no node", async () => {
        mockNode.mockResolvedValue(null);
        expect((await POST()).status).toBe(409);
        expect(mockCall).not.toHaveBeenCalled();
    });

    it("reports an error when the node refuses", async () => {
        mockCall.mockRejectedValue(new Error("HTTP 503"));
        const res = await POST();
        expect(res.status).toBe(502);
        expect((await res.json()).success).toBe(false);
    });
});
