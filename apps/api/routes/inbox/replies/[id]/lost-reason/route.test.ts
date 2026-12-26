import { describe, expect, it, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";

vi.mock("@/lib/auth", () => ({ getCurrentContextFromRequest: vi.fn() }));
vi.mock("@/modules/inbox/actionInboxService", () => ({ saveReplyLostReason: vi.fn().mockResolvedValue({ leadId: "lead-1" }) }));

import { POST } from "./route";
import { getCurrentContextFromRequest } from "@/lib/auth";
import { saveReplyLostReason } from "@/modules/inbox/actionInboxService";

const post = (body: unknown) =>
    POST(new NextRequest("http://localhost:3001/inbox/replies/msg-1/lost-reason", { method: "POST", body: JSON.stringify(body) }), {
        params: Promise.resolve({ id: "msg-1" }),
    });

describe("POST /inbox/replies/:id/lost-reason", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        (getCurrentContextFromRequest as any).mockResolvedValue({ userId: "user-1", teamId: "team-a" });
    });

    it("needs a signed-in member of a team", async () => {
        (getCurrentContextFromRequest as any).mockResolvedValue({ userId: "user-1", teamId: null });
        expect((await post({ reason: "PRICE" })).status).toBe(401);
        expect(saveReplyLostReason).not.toHaveBeenCalled();
    });

    it.each([{}, { reason: "" }, { reason: "TOO_FAR" }, { reason: "OTHER", note: "x".repeat(201) }])("refuses %o and saves nothing", async (body) => {
        expect((await post(body)).status).toBe(400);
        expect(saveReplyLostReason).not.toHaveBeenCalled();
    });

    it("saves the reason within the caller's team, with the note trimmed", async () => {
        expect((await post({ reason: "OTHER", note: "  Merged with a rival " })).status).toBe(200);
        expect(saveReplyLostReason).toHaveBeenCalledWith("team-a", "msg-1", { reason: "OTHER", note: "Merged with a rival" });
    });
});
