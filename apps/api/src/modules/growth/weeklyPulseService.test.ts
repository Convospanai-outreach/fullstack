import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { db, send, getGrowthPulse } = vi.hoisted(() => ({
    db: {
        featureFlag: { findUnique: vi.fn() },
        teamMember: { findMany: vi.fn() },
        weeklyPulseLog: { findMany: vi.fn(), create: vi.fn(), delete: vi.fn() },
    },
    send: vi.fn(),
    getGrowthPulse: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/notifications", () => ({ SYSTEM_EMAIL_FROM: "CraftMyFunnel <from@example.test>" }));
vi.mock("resend", () => ({ Resend: class { emails = { send }; } }));
vi.mock("./growthPulse", () => ({ getGrowthPulse }));

import { emailStats } from "@/lib/emailHealth";
import { lastWeek } from "./period";
import { runWeeklyPulse } from "./weeklyPulseService";

/** A time on the India clock. */
const at = (value: string) => new Date(`${value}+05:30`);
const NINE = at("2026-12-21T09:05"); // a Monday
const LAST_MONDAY = new Date("2026-12-14T00:00:00Z");

const zero = { leads: 0, replies: 0, meetings: 0, won: 0 };
const pulse = (current = { ...zero, leads: 4 }, previous = zero) => ({
    isNewTeam: false, headline: "More leads came in and meetings stayed the same: 4 new leads, up from 0, and 0 meetings, the same as before.",
    period: lastWeek(NINE), previousPeriod: lastWeek(lastWeek(NINE).from), numbers: { current, previous }, funnel: [], actions: [],
});
const member = (id: string, teamId = "team-a", over: Record<string, unknown> = {}, user: Record<string, unknown> = {}) => ({
    teamId, role: "member", team: { name: `Name of ${teamId}` },
    user: { id, email: `${id}@example.test`, name: id, settings: null, ...user }, ...over,
});
const prefs = (emailGlobal: boolean, weeklyPulseEnabled: boolean) => ({ settings: { notifications: { emailGlobal, weeklyPulseEnabled } } });
const sentTo = () => send.mock.calls.map(([email]) => email.to);
const claim = (userId: string, teamId = "team-a") => ({ userId, teamId, weekStart: LAST_MONDAY });

describe("runWeeklyPulse", () => {
    let errors: ReturnType<typeof vi.spyOn>;

    beforeEach(() => {
        vi.resetAllMocks();
        vi.stubEnv("RESEND_API_KEY", "re_test");
        errors = vi.spyOn(console, "error").mockImplementation(() => undefined);
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        db.featureFlag.findUnique.mockResolvedValue({ isEnabled: true });
        db.teamMember.findMany.mockResolvedValue([member("priya")]);
        db.weeklyPulseLog.findMany.mockResolvedValue([]);
        db.weeklyPulseLog.create.mockResolvedValue({});
        db.weeklyPulseLog.delete.mockResolvedValue({});
        getGrowthPulse.mockResolvedValue(pulse());
        send.mockResolvedValue({ data: { id: "email-1" }, error: null });
    });
    afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });

    it("sends only on Monday from 9:00 to 12:59 India time, and asks the database nothing at any other time", async () => {
        for (const time of ["2026-12-21T08:59:59", "2026-12-21T13:00", "2026-12-20T10:00", "2026-12-22T10:00", "2026-12-21T00:00", "2026-12-21T21:00"]) {
            await runWeeklyPulse(at(time));
        }
        expect(db.featureFlag.findUnique).not.toHaveBeenCalled();
        expect(db.teamMember.findMany).not.toHaveBeenCalled();
        expect(send).not.toHaveBeenCalled();

        for (const time of ["2026-12-21T09:00", "2026-12-21T10:30", "2026-12-21T12:59:59"]) {
            expect(await runWeeklyPulse(at(time)), time).toMatchObject({ sent: 1 });
        }
    });

    it("sends the last full week, claimed by its India Monday before the email goes out", async () => {
        await runWeeklyPulse(NINE);
        expect(getGrowthPulse).toHaveBeenCalledWith("team-a", { from: at("2026-12-14T00:00"), to: at("2026-12-21T00:00") }, NINE);
        expect(db.weeklyPulseLog.create).toHaveBeenCalledWith({ data: claim("priya") });
        expect(db.weeklyPulseLog.create.mock.invocationCallOrder[0]!).toBeLessThan(send.mock.invocationCallOrder[0]!);
        expect(send).toHaveBeenCalledWith(
            {
                from: "CraftMyFunnel <from@example.test>", to: "priya@example.test", html: expect.stringContaining("Hello, priya."),
                subject: "Growth Pulse: More leads came in and meetings stayed the same", text: expect.stringContaining("New leads: 4, up from 0"),
            },
            { idempotencyKey: "weekly-pulse:priya:team-a:2026-12-14" }
        );
        expect(db.weeklyPulseLog.delete).not.toHaveBeenCalled();
    });

    it("reads the switch on every run, and nothing else while it is off or unset", async () => {
        for (const row of [null, { isEnabled: false }]) {
            db.featureFlag.findUnique.mockResolvedValue(row);
            expect(await runWeeklyPulse(NINE)).toMatchObject({ sent: 0, failed: 0 });
        }
        expect(db.featureFlag.findUnique).toHaveBeenCalledTimes(2);
        expect(db.featureFlag.findUnique).toHaveBeenCalledWith({ where: { key: "growth_pulse" }, select: { isEnabled: true } });
        for (const query of [db.teamMember.findMany, db.weeklyPulseLog.findMany, getGrowthPulse, send]) expect(query).not.toHaveBeenCalled();
    });

    it("sends nothing without a Resend key", async () => {
        vi.stubEnv("RESEND_API_KEY", "");
        await runWeeklyPulse(NINE);
        expect(db.teamMember.findMany).not.toHaveBeenCalled();
    });

    it("leaves out who switched it off, who switched all email off, and roles that can't see the page", async () => {
        db.teamMember.findMany.mockResolvedValue([
            member("weekly-off", "team-a", {}, prefs(true, false)), member("all-off", "team-a", {}, prefs(false, true)),
            member("no-role", "team-a", { role: "guest" }), member("on", "team-a", {}, prefs(true, true)),
            member("viewer", "team-a", { role: "viewer" }), member("no-row", "team-a", {}, { settings: { notifications: null } }),
        ]);
        await runWeeklyPulse(NINE);
        expect(sentTo()).toEqual(["on@example.test", "viewer@example.test", "no-row@example.test"]);
    });

    it("works a team's pulse out once, and only when someone is left to send to", async () => {
        db.teamMember.findMany.mockResolvedValue([
            member("a1"), member("a2"), member("b1", "team-b"), member("off", "team-c", {}, prefs(true, false)),
        ]);
        db.weeklyPulseLog.findMany.mockResolvedValue([{ userId: "b1", teamId: "team-b" }, { userId: "a1", teamId: "team-b" }]);
        await runWeeklyPulse(NINE);
        expect(db.weeklyPulseLog.findMany).toHaveBeenCalledWith({ where: { weekStart: LAST_MONDAY }, select: { userId: true, teamId: true } });
        expect(getGrowthPulse.mock.calls.map(([team]) => team)).toEqual(["team-a"]);
        expect(sentTo()).toEqual(["a1@example.test", "a2@example.test"]);
    });

    it("sends one email per team, named, to a person with two teams, and one when a membership is saved twice", async () => {
        db.teamMember.findMany.mockResolvedValue([member("two"), member("two", "team-b"), member("one"), member("one")]);
        await runWeeklyPulse(NINE);
        const texts = send.mock.calls.map(([email, options]) => [email.to, /^Team: (.*)$/m.exec(email.text)?.[1], options.idempotencyKey]);
        expect(texts).toEqual([
            ["two@example.test", "Name of team-a", "weekly-pulse:two:team-a:2026-12-14"],
            ["one@example.test", undefined, "weekly-pulse:one:team-a:2026-12-14"],
            ["two@example.test", "Name of team-b", "weekly-pulse:two:team-b:2026-12-14"],
        ]);
    });

    it("names the team even when the person's other team sends nothing", async () => {
        db.teamMember.findMany.mockResolvedValue([member("two"), member("two", "team-b", { role: "guest" })]);
        await runWeeklyPulse(NINE);
        expect(send).toHaveBeenCalledTimes(1);
        expect(send.mock.calls[0]![0].text).toContain("Team: Name of team-a");
    });

    it("skips a team that never had a lead or has nothing in either week, without logging it as sent", async () => {
        getGrowthPulse.mockResolvedValueOnce({ isNewTeam: true }).mockResolvedValueOnce(pulse(zero, zero));
        db.teamMember.findMany.mockResolvedValue([member("a"), member("b", "team-b")]);
        expect(await runWeeklyPulse(NINE)).toEqual({ sent: 0, alreadySent: 0, skippedTeams: 2, failed: 0 });
        expect(db.weeklyPulseLog.create).not.toHaveBeenCalled();
    });

    it("sends when any one number of either week is not zero", async () => {
        for (const key of ["leads", "replies", "meetings", "won"] as const) {
            getGrowthPulse.mockResolvedValueOnce(pulse({ ...zero, [key]: 1 }, zero)).mockResolvedValueOnce(pulse(zero, { ...zero, [key]: 1 }));
            for (const which of ["this week", "the week before"]) expect(await runWeeklyPulse(NINE), `${key} ${which}`).toMatchObject({ sent: 1 });
        }
    });

    it("goes on with the other teams, and the other people, when one fails", async () => {
        db.teamMember.findMany.mockResolvedValue([member("a", "bad-team"), member("b"), member("c")]);
        getGrowthPulse.mockRejectedValueOnce(new Error("query timed out"));
        db.weeklyPulseLog.create.mockRejectedValueOnce(new Error("db down"));
        expect(await runWeeklyPulse(NINE)).toMatchObject({ sent: 1, failed: 2 });
        expect(sentTo()).toEqual(["c@example.test"]);
        expect(emailStats().lastEmailErrorStatus).toBe(-1);
    });

    it("leaves an email that another worker claimed first to that worker", async () => {
        db.weeklyPulseLog.create.mockRejectedValue(Object.assign(new Error("unique"), { code: "P2002" }));
        expect(await runWeeklyPulse(NINE)).toEqual({ sent: 0, alreadySent: 0, skippedTeams: 0, failed: 0 });
        expect(send).not.toHaveBeenCalled();
        expect(db.weeklyPulseLog.delete).not.toHaveBeenCalled();
    });

    it("gives the claim back when Resend refuses or can't be reached, and counts it for the heartbeat", async () => {
        const failures: Array<[() => void, number]> = [
            [() => send.mockResolvedValueOnce({ data: null, error: { name: "rate_limit_exceeded", message: "slow down", statusCode: 429 } }), 429],
            [() => send.mockResolvedValueOnce({ data: null, error: { name: "concurrent_idempotent_requests", message: "in progress", statusCode: 409 } }), 409],
            [() => send.mockResolvedValueOnce({ data: null, error: { name: "application_error", message: "no answer", statusCode: null } }), 0],
            [() => send.mockRejectedValueOnce(new Error("socket closed")), 0],
        ];
        for (const [fail, status] of failures) {
            const before = emailStats().emailFailed;
            db.weeklyPulseLog.delete.mockClear();
            fail();
            expect(await runWeeklyPulse(NINE)).toMatchObject({ sent: 0, failed: 1 });
            expect(db.weeklyPulseLog.delete).toHaveBeenCalledWith({ where: { userId_teamId_weekStart: claim("priya") } });
            expect(emailStats()).toMatchObject({ emailFailed: before + 1, lastEmailErrorStatus: status });
        }
    });

    it("counts an email Resend already had, with other numbers, as sent: the claim stays", async () => {
        send.mockResolvedValue({ data: null, error: { name: "invalid_idempotent_request", message: "key used with another body", statusCode: 409 } });
        const before = emailStats();
        expect(await runWeeklyPulse(NINE)).toEqual({ sent: 0, alreadySent: 1, skippedTeams: 0, failed: 0 });
        expect(db.weeklyPulseLog.delete).not.toHaveBeenCalled();
        expect(emailStats()).toEqual(before);
    });

    it("says so when the claim can't be given back, and never writes an address to the log", async () => {
        send.mockResolvedValue({ data: null, error: { name: "validation_error", message: "bad address priya@example.test", statusCode: 422 } });
        db.weeklyPulseLog.delete.mockRejectedValue(new Error("db down"));
        await runWeeklyPulse(NINE);
        const logged = errors.mock.calls.flat().join(" ");
        expect(logged).toContain("Could not release user priya in team team-a, so this week's email will not be tried again: db down");
        expect(logged).not.toContain("@");
    });
});
