/**
 * The Monday email against a real Postgres. Same guard as growthPulse.db.test.ts: it writes rows, so it runs only against
 * a throwaway loopback database (CI's API job). No email leaves: Resend is a fake that keeps idempotency keys as Resend's
 * docs describe. A run covers every team in the database, so the tests look only at their own people, in weeks of 2031
 * where no other test has data.
 */
import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";

const { hold, resend } = vi.hoisted(() => ({
    /** Runs before each pulse is worked out: after a run has read who is left, before it claims anyone. */
    hold: { before: async (_teamId: string) => {} },
    resend: {
        /** What Resend took, by idempotency key. */
        taken: new Map<string, { to: string; subject: string; html: string; text: string }>(),
        answer: (_key: string): "ok" | "refuse" | "lose the answer" => "ok",
    },
}));
vi.mock("resend", () => ({
    Resend: class {
        emails = {
            send: async (email: { to: string; subject: string; html: string; text: string }, { idempotencyKey: key }: { idempotencyKey: string }) => {
                const answer = resend.answer(key);
                if (answer === "refuse") return { data: null, error: { name: "internal_server_error", message: "down", statusCode: 500 } };
                const before = resend.taken.get(key);
                if (before && JSON.stringify(before) !== JSON.stringify(email)) return { data: null, error: { name: "invalid_idempotent_request", message: "used", statusCode: 409 } };
                resend.taken.set(key, email);
                if (answer === "lose the answer") return { data: null, error: { name: "application_error", message: "Unable to fetch data", statusCode: null } };
                return { data: { id: key }, error: null };
            },
        };
    },
}));
vi.mock("./growthPulse", async (original) => {
    const real = await original<typeof import("./growthPulse")>();
    return { ...real, getGrowthPulse: async (...args: Parameters<typeof real.getGrowthPulse>) => { await hold.before(args[0]); return real.getGrowthPulse(...args); } };
});

const DISPOSABLE = ["/craftmyfunnel_api_ci", "/cmf_mcp_review"];
const target = (() => { try { return new URL(process.env["DATABASE_URL"] ?? ""); } catch { return null; } })();
const disposable = !!target && ["localhost", "127.0.0.1"].includes(target.hostname) && DISPOSABLE.includes(target.pathname);

/** A time on the India clock. 10 March 2031 is a Monday; the week the email is about is 3 to 9 March. */
const at = (value: string) => new Date(`${value}+05:30`);
const NINE = at("2031-03-10T09:10");
const TEN = at("2031-03-10T10:10");
const ELEVEN = at("2031-03-10T11:10");
const IN_THE_WEEK = at("2031-03-05T10:00");

describe.skipIf(!disposable)("the Monday email with a real database", () => {
    let prisma: typeof import("@/lib/db")["prisma"];
    let runWeeklyPulse: typeof import("./weeklyPulseService")["runWeeklyPulse"];
    const teams: string[] = [];
    const users: string[] = [];

    async function newTeam(name = "Weekly pulse test", leads = 1) {
        const id = `weekly-pulse-${randomUUID()}`;
        await prisma.team.create({ data: { id, name } });
        teams.push(id);
        for (let i = 0; i < leads; i++) await prisma.lead.create({ data: { teamId: id, source: "landing_page", createdAt: IN_THE_WEEK } });
        return id;
    }
    async function newPerson(teamIds: string[], over: { user?: object; member?: object; prefs?: object } = {}) {
        const id = `weekly-pulse-${randomUUID()}`;
        await prisma.user.create({ data: { id, email: `${id}@example.test`, name: "Priya", ...over.user } });
        users.push(id);
        for (const teamId of teamIds) await prisma.teamMember.create({ data: { teamId, userId: id, email: `${id}@example.test`, status: "active", ...over.member } });
        if (over.prefs) await prisma.settings.create({ data: { userId: id, notifications: { create: { userId: id, ...over.prefs } } } });
        return id;
    }
    /** The emails Resend took for this person. */
    const emailsTo = (id: string) => [...resend.taken.values()].filter(({ to }) => to === `${id}@example.test`);
    const claims = (userId: string) => prisma.weeklyPulseLog.count({ where: { userId } });
    const setSwitch = (isEnabled: boolean) =>
        prisma.featureFlag.upsert({ where: { key: "growth_pulse" }, create: { key: "growth_pulse", isEnabled }, update: { isEnabled } });

    beforeAll(async () => {
        ({ prisma } = await import("@/lib/db"));
        ({ runWeeklyPulse } = await import("./weeklyPulseService"));
    });
    beforeEach(async () => {
        vi.stubEnv("RESEND_API_KEY", "re_test");
        vi.spyOn(console, "error").mockImplementation(() => undefined);
        vi.spyOn(console, "warn").mockImplementation(() => undefined);
        resend.taken.clear();
        resend.answer = () => "ok";
        hold.before = async () => {};
        await setSwitch(true);
    });
    afterEach(() => { vi.restoreAllMocks(); vi.unstubAllEnvs(); });
    afterAll(async () => {
        await prisma.featureFlag.deleteMany({ where: { key: "growth_pulse" } });
        await prisma.meeting.deleteMany({ where: { teamId: { in: teams } } });
        await prisma.lead.deleteMany({ where: { teamId: { in: teams } } });
        await prisma.teamMember.deleteMany({ where: { teamId: { in: teams } } });
        await prisma.notificationSettings.deleteMany({ where: { userId: { in: users } } });
        await prisma.settings.deleteMany({ where: { userId: { in: users } } });
        await prisma.user.deleteMany({ where: { id: { in: users } } });
        await prisma.team.deleteMany({ where: { id: { in: teams } } });
    });

    it("tries again an hour after a failure, and does not repeat what went out", async () => {
        const id = await newPerson([await newTeam()]);
        resend.answer = (key) => (key.includes(id) ? "refuse" : "ok");
        await runWeeklyPulse(NINE);
        expect(emailsTo(id)).toHaveLength(0);
        expect(await claims(id)).toBe(0);

        resend.answer = () => "ok";
        await runWeeklyPulse(TEN);
        expect(emailsTo(id)).toHaveLength(1);
        expect(await prisma.weeklyPulseLog.findMany({ where: { userId: id }, select: { weekStart: true } })).toEqual([{ weekStart: new Date("2031-03-03T00:00:00Z") }]);

        resend.taken.clear(); // a second send would show, even with the same key and text
        await runWeeklyPulse(ELEVEN);
        expect(emailsTo(id)).toHaveLength(0);
    });

    it("sends the next week's email the next Monday", async () => {
        const id = await newPerson([await newTeam()]);
        await runWeeklyPulse(NINE);
        await runWeeklyPulse(at("2031-03-17T09:10")); // the lead is in the week before the one it is about
        expect(emailsTo(id).map(({ text }) => /New leads: .*/.exec(text)![0])).toEqual(["New leads: 1, up from 0", "New leads: 0, down from 1"]);
    });

    it("sends one email when two workers run at the same time", async () => {
        const team = await newTeam();
        const id = await newPerson([team]);
        // Both wait here until both have read that nobody has this week's email yet, so only the claim can stop the second.
        let waiting = 0;
        let open = () => {};
        const both = new Promise<void>((resolve) => { open = resolve; });
        hold.before = async (teamId) => {
            if (teamId !== team) return;
            if (++waiting === 2) open();
            await both;
        };
        let sends = 0;
        resend.answer = (key) => { if (key.includes(id)) sends++; return "ok"; };
        // Started one after the other: when a file imports a mocked module twice at once, vitest gives the second import the real one.
        const first = runWeeklyPulse(NINE);
        await vi.waitFor(() => expect(waiting).toBe(1), 10_000);
        await Promise.all([first, runWeeklyPulse(NINE)]);
        expect(waiting).toBe(2);
        expect(sends).toBe(1);
        expect(await claims(id)).toBe(1);
    });

    it("does not send twice when Resend's answer was lost, whether or not the numbers have moved", async () => {
        const [same, moved] = [await newTeam(), await newTeam()];
        const [a, b] = [await newPerson([same]), await newPerson([moved])];
        const tries: string[] = [];
        resend.answer = (key) => {
            if (!key.includes(a) && !key.includes(b)) return "ok";
            tries.push(key);
            return "lose the answer";
        };
        await runWeeklyPulse(NINE);
        expect([await claims(a), await claims(b)]).toEqual([0, 0]);

        await prisma.lead.create({ data: { teamId: moved, source: "landing_page", createdAt: IN_THE_WEEK } });
        resend.answer = (key) => { if (key.includes(a) || key.includes(b)) tries.push(key); return "ok"; };
        await runWeeklyPulse(TEN);
        expect(tries).toHaveLength(4);
        expect(new Set(tries).size).toBe(2); // the same key both times, so Resend can tell
        expect(emailsTo(a)).toHaveLength(1);
        expect(emailsTo(b).map(({ text }) => /New leads: .*/.exec(text)![0])).toEqual(["New leads: 1, up from 0"]);
        expect([await claims(a), await claims(b)]).toEqual([1, 1]);

        await runWeeklyPulse(ELEVEN);
        expect(tries).toHaveLength(4);
    });

    it("sends to active people who can open the page and want the email, and to nobody else", async () => {
        const team = await newTeam();
        const wanted = {
            "no settings row": await newPerson([team]),
            "both on": await newPerson([team], { prefs: {} }),
            "daily email off": await newPerson([team], { prefs: { digestEnabled: false } }),
            viewer: await newPerson([team], { member: { role: "viewer" } }),
        };
        const unwanted = {
            "weekly email off": await newPerson([team], { prefs: { weeklyPulseEnabled: false } }),
            "all email off": await newPerson([team], { prefs: { emailGlobal: false } }),
            deactivated: await newPerson([team], { member: { status: "deactivated" } }),
            invited: await newPerson([team], { member: { status: "invited" } }),
            suspended: await newPerson([team], { user: { suspendedAt: new Date() } }),
            caller: await newPerson([team], { user: { enterpriseRole: "CALLER" } }),
            "content editor": await newPerson([team], { user: { enterpriseRole: "CMS_EDITOR" } }),
            removed: await newPerson([]),
        };
        await runWeeklyPulse(NINE);
        for (const [who, id] of Object.entries(wanted)) expect(emailsTo(id), who).toHaveLength(1);
        for (const [who, id] of Object.entries(unwanted)) expect(emailsTo(id), who).toHaveLength(0);
    });

    it("sends nothing while the switch is off", async () => {
        const id = await newPerson([await newTeam()]);
        await setSwitch(false);
        await runWeeklyPulse(NINE);
        expect(emailsTo(id)).toHaveLength(0);
        expect(await claims(id)).toBe(0);
    });

    it("skips a team with no leads ever and a team with two empty weeks, and logs neither as sent", async () => {
        const quiet = await newTeam("Quiet", 0);
        await prisma.lead.create({ data: { teamId: quiet, source: "landing_page", createdAt: at("2031-02-23T23:59") } }); // the day before both weeks
        const ids = [await newPerson([await newTeam("New", 0)]), await newPerson([quiet])];
        await runWeeklyPulse(NINE);
        for (const id of ids) {
            expect(emailsTo(id)).toHaveLength(0);
            expect(await claims(id)).toBe(0);
        }
    });

    it("sends one email per team to a person in two, each with its own team's name and numbers", async () => {
        const id = await newPerson([await newTeam("North", 2), await newTeam("South", 3)]);
        await runWeeklyPulse(NINE);
        const said = emailsTo(id).map(({ text }) => [/^Team: (.*)$/m.exec(text)![1], /New leads: .*/.exec(text)![0]]);
        expect(said.sort()).toEqual([["North", "New leads: 2, up from 0"], ["South", "New leads: 3, up from 0"]]);
    });

    it("gives the numbers the page gives for the same team and week, and no HTML that people typed", async () => {
        const bad = "<b>Bad</b>";
        const team = await newTeam(bad, 2);
        const lead = await prisma.lead.create({ data: { teamId: team, fullName: bad, company: bad, source: bad, createdAt: IN_THE_WEEK, status: "WON", wonAt: at("2031-03-06T10:00") } });
        await prisma.message.create({ data: { leadId: lead.id, content: bad, direction: "INBOUND", platform: "EMAIL", createdAt: at("2031-03-05T12:00") } });
        await prisma.meeting.create({ data: { teamId: team, leadId: lead.id, title: bad, startTime: NINE, endTime: TEN, createdAt: at("2031-03-02T12:00") } });
        const id = await newPerson([team, await newTeam("Other", 0)], { user: { name: bad } });
        await runWeeklyPulse(NINE);

        // The page's request: GET /analytics/pulse with no week.
        const [{ getGrowthPulse }, { parseWeek }] = await Promise.all([import("./growthPulse"), import("./period")]);
        const page = await getGrowthPulse(team, parseWeek(null, NINE)!, NINE);
        if (page.isNewTeam) throw new Error("the page has no numbers");
        expect(page.numbers).toEqual({ current: { leads: 3, replies: 1, meetings: 0, won: 1 }, previous: { leads: 0, replies: 0, meetings: 1, won: 0 } });

        const [email] = emailsTo(id);
        expect(email!.text).toContain([
            page.headline, "", "Everything that happened in the week, for any lead:", "New leads: 3, up from 0", "Leads who replied: 1, up from 0", "Meetings booked: 0, down from 1", "Deals won: 1, up from 0",
        ].join("\n"));
        expect(page.actions.length).toBeGreaterThan(0);
        for (const { what, why } of page.actions) expect(email!.text).toContain(`- ${what}\n  ${why}\n`);
        expect(email!.html).not.toContain(bad);
        expect(email!.html.split("&lt;b&gt;Bad&lt;/b&gt;")).toHaveLength(4); // the greeting, and the team twice; never the lead
        expect(email!.subject).not.toContain("Bad");
    });

    it("saves the switch from the settings page, and reads it back", async () => {
        const { settingsService } = await import("@/modules/settings/service/settingsService");
        const id = await newPerson([await newTeam()]);
        expect((await settingsService.getSettingsForClient(id)).notifications).toMatchObject({ weeklyPulseEnabled: true });
        await settingsService.updateNotifications(id, { weeklyPulseEnabled: false });
        expect((await settingsService.getSettingsForClient(id)).notifications).toMatchObject({ weeklyPulseEnabled: false, digestEnabled: true });
        await runWeeklyPulse(NINE);
        expect(emailsTo(id)).toHaveLength(0);
    });

    it("goes with its person and with its team", async () => {
        const [kept, gone] = [await newTeam(), await newTeam()];
        const [a, b] = [await newPerson([kept]), await newPerson([kept])];
        const weekStart = new Date("2031-03-03T00:00:00Z");
        await prisma.weeklyPulseLog.createMany({ data: [{ userId: a, teamId: kept, weekStart }, { userId: a, teamId: gone, weekStart }, { userId: b, teamId: kept, weekStart }] });
        await prisma.lead.deleteMany({ where: { teamId: gone } });
        await prisma.team.delete({ where: { id: gone } });
        await prisma.teamMember.deleteMany({ where: { userId: b } });
        await prisma.user.delete({ where: { id: b } });
        expect(await prisma.weeklyPulseLog.findMany({ where: { teamId: { in: [kept, gone] } }, select: { userId: true, teamId: true } })).toEqual([{ userId: a, teamId: kept }]);
    });

    it("the migration switches it off for people with the daily email off, and for nobody else", async () => {
        const sql = readFileSync("prisma/migrations/20261225010000_weekly_pulse/migration.sql", "utf8");
        const update = /^UPDATE .*;$/m.exec(sql)![0];
        const people = {
            "daily off": await newPerson([], { prefs: { digestEnabled: false } }),
            "both on": await newPerson([], { prefs: {} }),
            "all email off": await newPerson([], { prefs: { emailGlobal: false } }),
        };
        // Undone at the end: the statement is for every row in the table, and other tests have rows too.
        const undo = new Error("undo");
        let after: Array<{ userId: string; weeklyPulseEnabled: boolean }> = [];
        await prisma.$transaction(async (tx) => {
            await tx.$executeRawUnsafe(update);
            after = await tx.notificationSettings.findMany({ where: { userId: { in: Object.values(people) } }, select: { userId: true, weeklyPulseEnabled: true } });
            throw undo;
        }).catch((error) => { if (error !== undo) throw error; });
        expect(Object.fromEntries(Object.entries(people).map(([who, id]) => [who, after.find((row) => row.userId === id)?.weeklyPulseEnabled])))
            .toEqual({ "daily off": false, "both on": true, "all email off": true });
    });
});
