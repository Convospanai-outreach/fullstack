import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest, NextResponse } from "next/server";
import { APIError } from "@/lib/apiResponse";

const h = vi.hoisted(() => ({ currentPlan: vi.fn(), needsYou: vi.fn(), edge: vi.fn(), inbox: vi.fn(), notifications: vi.fn(), teams: vi.fn() }));
vi.mock("../billing/current-plan/route", () => ({ GET: h.currentPlan }));
vi.mock("../dashboard/needs-you/route", () => ({ GET: h.needsYou }));
vi.mock("../edge/details/route", () => ({ GET: h.edge }));
vi.mock("../inbox/counts/route", () => ({ GET: h.inbox }));
vi.mock("../notifications/route", () => ({ GET: h.notifications }));
vi.mock("../user/teams/route", () => ({ GET: h.teams }));

import { GET } from "./route";

describe("GET /api/frame", () => {
    const req = new NextRequest("http://localhost/frame");
    beforeEach(() => {
        for (const [name, get] of Object.entries(h)) get.mockReset().mockImplementation(async () => NextResponse.json({ from: name }));
        vi.spyOn(console, "error").mockImplementation(() => {});
    });

    it("gives every route the caller's own request, so each checks who is asking", async () => {
        const body = await (await GET(req)).json();
        for (const get of Object.values(h)) expect(get).toHaveBeenCalledWith(req);
        expect(body).toEqual({
            "billing/current-plan": { status: 200, body: { from: "currentPlan" } },
            "dashboard/needs-you": { status: 200, body: { from: "needsYou" } },
            "edge/details": { status: 200, body: { from: "edge" } },
            "inbox/counts": { status: 200, body: { from: "inbox" } },
            "notifications": { status: 200, body: { from: "notifications" } },
            "user/teams": { status: 200, body: { from: "teams" } },
        });
    });

    it("passes on a refusal or a failure of one part and still answers the others", async () => {
        h.inbox.mockImplementation(async () => NextResponse.json({ error: "Unauthorized" }, { status: 401 }));
        h.edge.mockRejectedValue(new APIError("Multiple teams found.", 409, "WORKSPACE_SELECTION_REQUIRED"));
        h.needsYou.mockRejectedValue(new Error("secret database detail"));
        const res = await GET(req);
        const body = await res.json();
        expect(res.status).toBe(200);
        expect(body["inbox/counts"]).toEqual({ status: 401, body: { error: "Unauthorized" } });
        expect(body["edge/details"]).toEqual({ status: 409, body: { error: "Multiple teams found.", code: "WORKSPACE_SELECTION_REQUIRED" } });
        expect(body["dashboard/needs-you"].status).toBe(500);
        expect(JSON.stringify(body)).not.toContain("secret");
        expect(body["user/teams"].status).toBe(200);
    });
});
