import { beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";

const h = vi.hoisted(() => ({
    db: { campaign: { findFirst: vi.fn(), updateMany: vi.fn() }, sequenceStep: { findMany: vi.fn() }, landingPage: { findFirst: vi.fn() } },
    load: vi.fn(),
    enrollDrip: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma: h.db }));
vi.mock("@/lib/auth", () => ({ getCurrentContextFromRequest: async () => ({ userId: "u1", teamId: "t1" }) }));
vi.mock("@/lib/permissions", () => ({ checkTeamPermission: async () => true, TeamRole: { MEMBER: "member" } }));
vi.mock("@/lib/ai/teamVoice", () => ({ loadBannedPhrases: h.load }));
vi.mock("@/modules/playbooks/dripTriggers", () => ({ dripOf: (config: { dripPlaybook?: unknown } | null) => config?.dripPlaybook ?? null, enrollDrip: h.enrollDrip }));

import { POST as activate } from "./route";
import { POST as enroll } from "../enroll/route";

const post = (body: unknown) => new NextRequest("http://localhost/drip-playbooks", { method: "POST", body: JSON.stringify(body) });

describe("switching a drip playbook on, and adding a lead to one", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        h.db.campaign.findFirst.mockResolvedValue({ id: "c1", aiConfig: { dripPlaybook: { kind: "win_back", trigger: "inactivity" } } });
        h.db.sequenceStep.findMany.mockResolvedValue([{ stepType: "EMAIL", subject: "Hi", body: "Hello" }, { stepType: "EMAIL", subject: "Still cheap", body: "Hello" }]);
        h.load.mockResolvedValue(["cheap"]);
        h.enrollDrip.mockResolvedValue(null);
    });

    it("refuses both while an email uses a word the team never uses, and says which email", async () => {
        for (const res of [await activate(post({ campaignId: "c1", active: true })), await enroll(post({ campaignId: "c1", leadId: "l1" }))]) {
            expect(res.status).toBe(400);
            expect((await res.json()).error).toContain('message 2: "cheap"');
        }
        expect(h.db.campaign.updateMany).not.toHaveBeenCalled();
        expect(h.enrollDrip).not.toHaveBeenCalled();
    });

    it("switches on and adds the lead when the emails are clean", async () => {
        h.load.mockResolvedValue(["expensive"]);
        expect((await activate(post({ campaignId: "c1", active: true }))).status).toBe(200);
        expect(h.db.campaign.updateMany.mock.calls[0]![0].data.aiConfig.dripPlaybook.active).toBe(true);
        expect((await enroll(post({ campaignId: "c1", leadId: "l1" }))).status).toBe(200);
        expect(h.enrollDrip).toHaveBeenCalledTimes(1);
    });

    it("still says that a playbook has no emails, and always lets it be switched off", async () => {
        h.db.sequenceStep.findMany.mockResolvedValue([]);
        expect((await (await activate(post({ campaignId: "c1", active: true }))).json()).error).toBe("This playbook has no emails");
        expect((await activate(post({ campaignId: "c1", active: false }))).status).toBe(200);
    });
});
