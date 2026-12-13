import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const { auth, permission, setCap, record } = vi.hoisted(() => ({
    auth: vi.fn(), permission: vi.fn(), setCap: vi.fn(), record: vi.fn(),
}));

vi.mock("../_lib/auth", () => ({ validateExtensionAuth: auth }));
vi.mock("@/lib/permissions", () => ({ checkTeamPermission: permission, TeamRole: { MEMBER: "MEMBER" } }));
vi.mock("@/services/linkedInQueue", () => ({ setWeeklyInviteCap: setCap, MAX_WEEKLY_INVITE_CAP: 200 }));
vi.mock("@/services/extensionLeadCaptureService", () => ({ recordLinkedInEvent: record }));

import { POST as setLimit } from "./route";
import { POST as logEvent } from "../leads/[id]/linkedin-event/route";

const request = (body: unknown) =>
    new NextRequest("http://localhost/api/extension", { method: "POST", body: JSON.stringify(body) });
const event = (body: unknown) => logEvent(request(body), { params: Promise.resolve({ id: "lead-1" }) });

describe("extension queue routes", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        auth.mockResolvedValue({ ok: true, user: { id: "user-1" }, teamIds: ["team-1"] });
        permission.mockResolvedValue(true);
        record.mockResolvedValue({ success: true });
    });

    it("saves a limit for the signed-in person only", async () => {
        expect((await setLimit(request({ weeklyInviteCap: 40 }))).status).toBe(200);
        expect(setCap).toHaveBeenCalledWith("user-1", 40);
    });

    it.each([0, 201, 1.5, "lots"])("refuses a limit of %s", async (weeklyInviteCap) => {
        expect((await setLimit(request({ weeklyInviteCap }))).status).toBe(400);
        expect(setCap).not.toHaveBeenCalled();
    });

    it("logs an opt-out against the person's own team", async () => {
        expect((await event({ event: "stop" })).status).toBe(200);
        expect(record).toHaveBeenCalledWith({ teamId: "team-1", userId: "user-1", leadId: "lead-1", event: "stop" });
    });

    it("refuses a viewer and an unknown event without changing anything", async () => {
        permission.mockResolvedValueOnce(false);
        expect((await event({ event: "stop" })).status).toBe(403);
        expect((await event({ event: "delete" })).status).toBe(400);
        expect(record).not.toHaveBeenCalled();
    });

    it("answers 404 for a lead that isn't in the team", async () => {
        record.mockRejectedValue(new Error("Lead not found"));
        expect((await event({ event: "accepted" })).status).toBe(404);
    });
});
