import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ getCurrentContext: vi.fn(), initialize: vi.fn(), getAllTools: vi.fn() }));
vi.mock("@/lib/auth", () => ({ getCurrentContext: m.getCurrentContext }));
vi.mock("@/lib/mcp/McpManager", () => ({ mcpManager: { initialize: m.initialize, getAllTools: m.getAllTools } }));

import { GET } from "./route";

beforeEach(() => {
    vi.resetAllMocks();
    m.getAllTools.mockResolvedValue([{ name: "tool" }]);
});

describe("GET /mcp/tools", () => {
    it("refuses a caller with no team", async () => {
        m.getCurrentContext.mockResolvedValue({ userId: "u1", teamId: null });
        const res = await GET({} as any);
        expect(res.status).toBe(401);
        expect(m.getAllTools).not.toHaveBeenCalled();
    });

    it("lists tools for a team member", async () => {
        m.getCurrentContext.mockResolvedValue({ userId: "u1", teamId: "t1" });
        const res = await GET({} as any);
        expect(res.status).toBe(200);
        expect((await res.json()).tools).toEqual([{ name: "tool" }]);
    });
});
