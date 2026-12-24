/**
 * The reply mood counts against a real Postgres. Same guard as growthPulse.db.test.ts: it writes rows, so it runs only
 * against a throwaway loopback database (CI's API job).
 */
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { lastWeek, thisWeekSoFar } from "./period";
import type { ReplyMoodWeek } from "./replyMood";

const DISPOSABLE = ["/craftmyfunnel_api_ci", "/cmf_mcp_review"];
const target = (() => { try { return new URL(process.env["DATABASE_URL"] ?? ""); } catch { return null; } })();
const disposable = !!target && ["localhost", "127.0.0.1"].includes(target.hostname) && DISPOSABLE.includes(target.pathname);

/** A time on the India clock. */
const at = (value: string) => new Date(`${value}+05:30`);
const NOW = at("2026-12-24T14:15");
const LONG_AGO = at("2026-01-01T00:00");
const NONE = { interested: 0, question: 0, notInterested: 0, askedToStop: 0, notRead: 0 };

type Label = { ai?: string; human?: string | null; savedAt?: Date };

// NOW is Thursday 24 Dec 2026 in India. Each test has its own team and works on Mon 14 to Sun 20 Dec unless it says otherwise.
describe.skipIf(!disposable)("reply mood with a real database", () => {
    let prisma: typeof import("@/lib/db")["prisma"];
    let getReplyMood: typeof import("./replyMood")["getReplyMood"];
    const teams: string[] = [];

    async function newTeam() {
        const id = `mood-db-${randomUUID()}`;
        await prisma.team.create({ data: { id, name: "Reply mood test" } });
        teams.push(id);
        const lead = (await prisma.lead.create({ data: { teamId: id, createdAt: LONG_AGO } })).id;
        /** An inbound message and the label rows saved for it. */
        const reply = async (createdAt: Date, labels: Label[] = [], over: Record<string, unknown> = {}) => {
            const message = await prisma.message.create({ data: { leadId: lead, content: "Hi", direction: "INBOUND", platform: "EMAIL", createdAt, ...over } });
            for (const { ai = "INTERESTED", human = null, savedAt = createdAt } of labels) {
                await prisma.replyTracker.create({
                    data: { leadId: lead, emailId: message.id, senderEmail: "", subject: "", body: "", aiClassification: ai, aiConfidence: 0.9, humanCorrection: human, receivedAt: savedAt },
                });
            }
        };
        const weeks = (period = lastWeek(NOW)): Promise<ReplyMoodWeek[]> => getReplyMood(id, period, LONG_AGO);
        return { reply, weeks };
    }
    const wednesday = at("2026-12-16T10:00");

    beforeAll(async () => {
        ({ prisma } = await import("@/lib/db"));
        ({ getReplyMood } = await import("./replyMood"));
    }, 60_000);

    afterAll(async () => {
        if (!prisma) return;
        const where = { teamId: { in: teams } };
        await prisma.replyTracker.deleteMany({ where: { lead: where } });
        await prisma.lead.deleteMany({ where });
        await prisma.team.deleteMany({ where: { id: { in: teams } } });
    }, 60_000);

    it("takes a person's correction over the AI, but not an empty one, ignoring case and outer spaces", async () => {
        const { reply, weeks } = await newTeam();
        await reply(wednesday, [{ ai: "INTERESTED", human: "NOT_INTERESTED" }]);
        await reply(wednesday, [{ ai: "INTERESTED", human: " dnc\n" }]);
        for (const human of ["", "  \t"]) await reply(wednesday, [{ ai: " question ", human }]);
        expect((await weeks())[0]).toMatchObject({ counts: { ...NONE, question: 2, notInterested: 1, askedToStop: 1 }, total: 4 });
    });

    it("counts a message with two label rows once: a corrected row first, then the newest", async () => {
        const { reply, weeks } = await newTeam();
        const [first, second, third] = ["11:00", "12:00", "13:00"].map((time) => at(`2026-12-16T${time}`)) as [Date, Date, Date];
        await reply(wednesday, [{ ai: "QUESTION", savedAt: first }, { ai: "INTERESTED", savedAt: second }]);
        // The older row was corrected, and the newest one holds only spaces.
        await reply(wednesday, [{ ai: "QUESTION", human: "DNC", savedAt: first }, { ai: "INTERESTED", savedAt: second }, { ai: "INTERESTED", human: " ", savedAt: third }]);
        await reply(wednesday, [{ ai: "QUESTION", human: "DNC", savedAt: first }, { ai: "QUESTION", human: "NOT_INTERESTED", savedAt: second }]);
        expect((await weeks())[0]).toMatchObject({ counts: { ...NONE, interested: 1, askedToStop: 1, notInterested: 1 }, total: 3 });
    });

    it("counts every message, also two from one lead, and keeps away messages and unread ones apart", async () => {
        const { reply, weeks } = await newTeam();
        for (const ai of ["INTERESTED", "INTERESTED", "OOO", "UNSURE", "SOMETHING_NEW"]) await reply(wednesday, [{ ai }]);
        await reply(wednesday);
        expect((await weeks())[0]).toMatchObject({ counts: { ...NONE, interested: 2, notRead: 3 }, total: 5, away: 1, rates: null });
    });

    it("counts email, Instagram and Facebook messages, not notes, sent messages or channels with no labels", async () => {
        const { reply, weeks } = await newTeam();
        for (const platform of ["EMAIL", "INSTAGRAM", "FACEBOOK", "email"]) await reply(wednesday, [{}], { platform });
        for (const platform of ["INTERNAL_NOTE", "LINKEDIN", "WHATSAPP"]) await reply(wednesday, [{}], { platform });
        await reply(wednesday, [{}], { direction: "OUTBOUND", status: "sent" });
        expect((await weeks())[0]).toMatchObject({ counts: { ...NONE, interested: 4 }, total: 4 });
    });

    it("puts a reply near midnight on Sunday in the right week in India", async () => {
        const { reply, weeks } = await newTeam();
        await reply(at("2026-12-13T23:59:59.999"), [{ ai: "QUESTION" }]);
        await reply(at("2026-12-14T00:00"), [{ ai: "INTERESTED" }]);
        await reply(at("2026-12-20T23:59:59.999"), [{ ai: "INTERESTED" }]);
        await reply(at("2026-12-21T00:00"), [{ ai: "DNC" }]);
        const [shown, before] = await weeks();
        expect(shown!.counts).toEqual({ ...NONE, interested: 2 });
        expect(before!.counts).toEqual({ ...NONE, question: 1 });
    });

    it("counts a reply in the week it came, also when its label was saved the next week", async () => {
        const { reply, weeks } = await newTeam();
        await reply(at("2026-12-20T22:00"), [{ ai: "INTERESTED", savedAt: at("2026-12-21T09:00") }]);
        const [soFar, last] = await weeks(thisWeekSoFar(NOW));
        expect(soFar!.total).toBe(0);
        expect(last!.counts).toEqual({ ...NONE, interested: 1 });
    });

    it("counts all eight weeks, the seven before whole even while this one is not over", async () => {
        const { reply, weeks } = await newTeam();
        await reply(at("2026-12-21T09:00"), [{}]);
        await reply(at("2026-12-24T15:00"), [{}]); // after now
        await reply(at("2026-12-20T20:00"), [{}]); // Sunday evening, later in its week than now is in this one
        await reply(at("2026-11-02T00:00"), [{}]); // the first moment of the eighth week
        await reply(at("2026-11-01T23:59:59"), [{}]); // the ninth
        expect((await weeks(thisWeekSoFar(NOW))).map(({ total }) => total)).toEqual([1, 1, 0, 0, 0, 0, 0, 1]);
    });

    it("shows another team only its own replies", async () => {
        const [a, b] = [await newTeam(), await newTeam()];
        await a.reply(wednesday, [{ ai: "INTERESTED" }]);
        await b.reply(wednesday, [{ ai: "DNC" }]);
        expect((await a.weeks())[0]!.counts).toEqual({ ...NONE, interested: 1 });
        expect((await b.weeks())[0]!.counts).toEqual({ ...NONE, askedToStop: 1 });
    });
});
