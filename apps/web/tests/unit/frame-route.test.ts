import { describe, expect, it, vi } from "vitest";
import { NextResponse } from "next/server";

const h = vi.hoisted(() => ({ approvals: vi.fn(), journey: vi.fn(), features: vi.fn(), banner: vi.fn() }));
vi.mock("@/app/api/approvals/route", () => ({ GET: h.approvals }));
vi.mock("@/app/api/dashboard/journey/route", () => ({ GET: h.journey }));
vi.mock("@/app/api/settings/hidden-features/route", () => ({ GET: h.features }));
vi.mock("@/app/api/site-banner/route", () => ({ GET: h.banner }));

import { GET } from "@/app/api/frame/route";

describe("GET /api/frame", () => {
    it("answers each part with that route's own answer, also when one refuses and one breaks", async () => {
        vi.spyOn(console, "error").mockImplementation(() => {});
        h.approvals.mockResolvedValue(NextResponse.json({ error: "Unauthorized" }, { status: 401 }));
        h.journey.mockRejectedValue(new Error("secret database detail"));
        h.features.mockResolvedValue(NextResponse.json({ features: [] }));
        h.banner.mockResolvedValue(NextResponse.json({ banner: null }));
        expect(await (await GET()).json()).toEqual({
            "approvals": { status: 401, body: { error: "Unauthorized" } },
            "dashboard/journey": { status: 500, body: { error: "Unavailable" } },
            "settings/hidden-features": { status: 200, body: { features: [] } },
            "site-banner": { status: 200, body: { banner: null } },
        });
    });
});
