import { beforeEach, describe, expect, it, vi } from "vitest";
import { emailStats } from "@/lib/emailHealth";

type Row = { id: string; teamId: string; status: string; createdAt: Date; autoDenyAt: Date | null; nudgedAt: Date | null; leadName?: string };
const h = vi.hoisted(() => ({
    rows: [] as any[], members: [] as any[], subs: {} as Record<string, any>,
    email: vi.fn(), memberFind: vi.fn(),
}));

// A small in-memory stand-in that evaluates the real where clauses, so a wrong filter shows up as a wrong send.
function matches(row: any, where: any): boolean {
    return Object.entries(where).every(([key, cond]: [string, any]) => {
        if (key === "OR") return cond.some((c: any) => matches(row, c));
        const v = row[key];
        if (cond === null || typeof cond !== "object") return v === cond;
        if (v === null) return false;
        if (cond instanceof Date) return v.getTime() === cond.getTime();
        return (!("gt" in cond) || v > cond.gt) && (!("lte" in cond) || v <= cond.lte);
    });
}
vi.mock("@/lib/db", () => ({
    prisma: {
        approvalRequest: {
            findMany: async ({ where, distinct }: any) => {
                const found = h.rows.filter((r) => matches(r, where)).sort((a, b) => a.createdAt - b.createdAt);
                return distinct ? [...new Set(found.map((r) => r.teamId))].map((teamId) => ({ teamId })) : found;
            },
            findFirst: async ({ where }: any) => h.rows.find((r) => matches(r, where)) ?? null,
            updateMany: async ({ where, data }: any) => {
                const found = h.rows.filter((r) => matches(r, where));
                found.forEach((r) => Object.assign(r, data));
                return { count: found.length };
            },
        },
        teamMember: { findMany: h.memberFind },
    },
}));
vi.mock("resend", () => ({ Resend: class { emails = { send: h.email }; } }));
vi.mock("@/lib/notifications", () => ({ SYSTEM_EMAIL_FROM: "CraftMyFunnel <system@example.com>" }));
vi.mock("@/lib/logger", () => ({ logger: { error: vi.fn(), info: vi.fn() } }));
// Plans are not looked at: a team on any plan, or none, is reminded. The mock lets a test prove that.
vi.mock("@/modules/billing/service/seats", () => ({ getTeamSubscription: async (teamId: string) => h.subs[teamId] ?? null }));

import { nudgeEmail, sendApprovalNudges } from "./approvalNudges";

const now = new Date("2026-12-01T10:00:00Z");
const hours = (n: number) => new Date(now.getTime() + n * 3600_000);
const row = (over: Partial<Row> = {}): Row => ({ id: "a", teamId: "t1", status: "PENDING", createdAt: hours(-19), autoDenyAt: hours(5), nudgedAt: null, leadName: "Jane Doe", ...over });
const pilot = (over = {}) => ({ plan: { name: "PRO" }, status: "active", currentPeriodEnd: hours(100), ...over });
const user = (over: any = {}) => ({ user: { id: "u1", email: "u1@example.com", settings: { notifications: { emailGlobal: true, emailCampaign: true } }, ...over } });
const prefs = (over: any) => user({ settings: { notifications: { emailGlobal: true, emailCampaign: true, ...over } } });

beforeEach(() => {
    vi.unstubAllEnvs();
    vi.stubEnv("RESEND_API_KEY", "re_test");
    h.rows = [row()];
    h.subs = { t1: pilot() };
    h.email.mockReset().mockResolvedValue({ data: { id: "e" }, error: null });
    h.memberFind.mockReset().mockResolvedValue([user()]);
});

describe("which queues get a reminder", () => {
    it.each<[string, Partial<Row>, number]>([
        ["waiting 18 hours", { createdAt: hours(-18) }, 1],
        ["waiting just under 18 hours", { createdAt: hours(-17.99) }, 0],
        ["no deadline", { autoDenyAt: null }, 1],
        ["past its deadline", { autoDenyAt: hours(-1) }, 0],
        ["already approved", { status: "APPROVED" }, 0],
        ["already reminded", { nudgedAt: hours(-10) }, 0],
    ])("%s", async (_name, over, sends) => {
        h.rows = [row(over)];
        await sendApprovalNudges(now);
        expect(h.email).toHaveBeenCalledTimes(sends);
    });

    it.each<[string, any]>([
        ["no subscription", null],
        ["another plan", pilot({ plan: { name: "GROWTH" } })],
        ["a canceled plan", pilot({ status: "canceled" })],
        ["an ended plan", pilot({ currentPeriodEnd: hours(-1) })],
        ["a trial", pilot({ status: "trialing" })],
    ])("reminds a team with %s too: every plan gets reminders", async (_name, sub) => {
        h.subs = { t1: sub };
        await sendApprovalNudges(now);
        expect(h.email).toHaveBeenCalledTimes(1);
        expect(h.rows[0].nudgedAt).toEqual(now);
    });

    it("reminds once: a second worker at the same moment, or a later sweep, sends nothing", async () => {
        h.rows = [row({ autoDenyAt: null })];
        await Promise.all([sendApprovalNudges(now), sendApprovalNudges(now)]);
        await sendApprovalNudges(hours(6));
        expect(h.email).toHaveBeenCalledTimes(1);
    });

    it("sends nothing when another worker claims the queue between the check and the claim", async () => {
        const { prisma } = await import("@/lib/db");
        const claim = vi.spyOn(prisma.approvalRequest, "updateMany").mockResolvedValueOnce({ count: 0 } as never);
        await sendApprovalNudges(now);
        claim.mockRestore();
        expect(h.email).not.toHaveBeenCalled();
    });

    it("waits four hours before reminding the same team about newer approvals", async () => {
        h.rows = [row({ nudgedAt: hours(-1) }), row({ id: "b" })];
        expect((await sendApprovalNudges(now)).emails).toBe(0);
        expect((await sendApprovalNudges(hours(3.1))).emails).toBe(1);
    });

    it("sends one message for the whole queue, counting only that team's approvals", async () => {
        h.rows = [row({ createdAt: hours(-30) }), row({ id: "b", createdAt: hours(-2), autoDenyAt: hours(22) }), row({ id: "c", teamId: "t2" })];
        await sendApprovalNudges(now);
        expect(h.email.mock.calls[0]![0].text).toMatch(/The next one expires on 1 Dec, 8:30\s?pm IST/);
        // Team t2 has no plan and is reminded too, with its own count.
        expect(h.email).toHaveBeenCalledTimes(2);
        expect(h.email.mock.calls[0]![0].text).toContain("2 approvals are waiting for you. The oldest has waited 30 hours.");
        expect(h.email.mock.calls[1]![0].text).toContain("1 approval is waiting for you.");
    });
});

describe("who gets it", () => {
    it("asks only for active owners and admins who are not suspended", async () => {
        await sendApprovalNudges(now);
        expect(h.memberFind.mock.calls[0]![0].where).toEqual({ teamId: "t1", status: "active", role: { in: ["owner", "admin"] }, user: { suspendedAt: null } });
    });

    it.each(["emailGlobal", "emailCampaign"])("sends no email when %s is off", async (key) => {
        h.memberFind.mockResolvedValue([prefs({ [key]: false })]);
        await sendApprovalNudges(now);
        expect(h.email).not.toHaveBeenCalled();
    });

    it("emails someone who has no settings saved", async () => {
        h.memberFind.mockResolvedValue([user({ settings: null })]);
        await sendApprovalNudges(now);
        expect(h.email).toHaveBeenCalledTimes(1);
    });

    it("claims nothing when email is not configured", async () => {
        vi.stubEnv("RESEND_API_KEY", "");
        await sendApprovalNudges(now);
        expect(h.rows[0].nudgedAt).toBeNull();
    });
});

describe("when a send fails", () => {
    it("tries again on the next sweep if nobody was reached", async () => {
        h.email.mockResolvedValueOnce({ data: null, error: { message: "down" } });
        expect((await sendApprovalNudges(now)).failed).toBe(1);
        expect(h.rows[0].nudgedAt).toBeNull();
        expect((await sendApprovalNudges(hours(0.25))).emails).toBe(1);
    });

    it("tells the worker heartbeat about each send", async () => {
        const before = emailStats();
        h.email.mockResolvedValueOnce({ data: null, error: { message: "down", statusCode: 503 } });
        await sendApprovalNudges(now);
        expect(emailStats()).toMatchObject({ emailFailed: before.emailFailed + 1, lastEmailErrorStatus: 503 });
        await sendApprovalNudges(hours(0.25));
        expect(emailStats()).toMatchObject({ emailSent: before.emailSent + 1, emailFailed: before.emailFailed + 1 });
    });

    it("counts a thrown email error as a failure, and does not email anyone twice when only some sends failed", async () => {
        h.memberFind.mockResolvedValue([user(), user({ id: "u2", email: "u2@example.com" })]);
        h.email.mockRejectedValueOnce(new Error("down"));
        expect(await sendApprovalNudges(now)).toEqual({ teams: 1, emails: 1, failed: 1 });
        await sendApprovalNudges(hours(4.5));
        expect(h.email.mock.calls.map((c) => c[0].to)).toEqual(["u1@example.com", "u2@example.com"]);
    });

    it("releases the claim if the approvers cannot be read, and still reminds the next team", async () => {
        h.rows = [row(), row({ id: "b", teamId: "t2" })];
        h.subs["t2"] = pilot();
        h.memberFind.mockRejectedValueOnce(new Error("db"));
        expect((await sendApprovalNudges(now)).emails).toBe(1);
        expect(h.rows[0].nudgedAt).toBeNull();
        expect(h.rows[1].nudgedAt).toEqual(now);
    });
});

describe("what it says", () => {
    it("carries the count, the wait, the deadline and the link, and no lead details", async () => {
        await sendApprovalNudges(now);
        const sent = h.email.mock.calls[0]![0];
        expect(sent.subject).toBe("1 approval waiting in CraftMyFunnel");
        expect(sent.text).toContain("has waited 19 hours");
        expect(sent.text).toMatch(/expires on 1 Dec, 8:30\s?pm IST/);
        expect(sent.text).toContain("Approvals that expire are rejected automatically.");
        expect(sent.text).toContain("/inbox?tab=approvals");
        expect(JSON.stringify(sent)).not.toContain("Jane");
    });

    it("leaves the deadline out when there is none", () => {
        expect(nudgeEmail({ count: 3, oldestHours: 40, nextExpiry: null }).text).not.toContain("expires");
    });
});
