/**
 * The message check report against a real, migrated Postgres: which saved checks count, once each, and for whom. Same
 * guard as lead-stage/leadStageRules.db.test.ts: it writes rows, so it runs only against a throwaway loopback database
 * (CI's API job).
 */
import { randomUUID } from "node:crypto";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type { CheckReason, MessageCheck } from "./copyProvenance";

const DISPOSABLE = ["/craftmyfunnel_api_ci", "/cmf_mcp_review"];
const target = (() => { try { return new URL(process.env["DATABASE_URL"] ?? ""); } catch { return null; } })();
const disposable = !!target && ["localhost", "127.0.0.1"].includes(target.hostname) && DISPOSABLE.includes(target.pathname);

const NOW = new Date();
const hoursAgo = (hours: number) => new Date(NOW.getTime() - hours * 3_600_000);
const DAYS_30 = 30 * 24;

const passed: MessageCheck = { v: 1, verdict: "SEND", reasons: [] };
const held = (...reasons: CheckReason[]): MessageCheck => ({ v: 1, verdict: "HOLD", reasons });
const approved = (check: MessageCheck): MessageCheck => ({ ...check, approved: true });
/** What the column holds: a check, a JSON null in its place, or no check at all. */
const provenance = (check?: MessageCheck | null) => ({ v: 1, node: "A", ...(check === undefined ? {} : { check }) }) as object;

describe.skipIf(!disposable)("the message check report with a real database", () => {
    let prisma: typeof import("@/lib/db")["prisma"];
    let JsonNull: typeof import("@prisma/client")["Prisma"]["JsonNull"];
    let messageCheckReport: typeof import("./messageCheckReport")["messageCheckReport"];
    const teams: string[] = [];
    const users: string[] = [];

    async function newTeam(checksMessages?: boolean) {
        const id = `check-db-${randomUUID()}`;
        await prisma.team.create({ data: { id, name: "Message check test" } });
        teams.push(id);
        if (checksMessages !== undefined) await prisma.organizationPolicy.create({ data: { organizationId: id, checksMessages } });
        const user = await prisma.user.create({ data: { email: `${id}@example.com` } });
        users.push(user.id);
        const campaign = await prisma.campaign.create({ data: { teamId: id, name: "Campaign" } });
        const lead = await prisma.lead.create({ data: { teamId: id, status: "CONTACTED", fullName: "Asha Rao" } });
        const approval = (check: MessageCheck | null | undefined, over: Record<string, unknown> = {}, createdAt = hoursAgo(1), actionType = "MESSAGE_SEND") =>
            prisma.approvalRequest.create({
                data: {
                    teamId: id, requesterId: user.id, actionType, entityType: "Lead", entityId: `${lead.id}:EMAIL`, createdAt,
                    payload: { channel: "EMAIL", leadId: lead.id, subject: "Held", body: "Held", copyProvenance: provenance(check), ...over },
                },
            });
        const email = (check: MessageCheck | null | undefined, over: Record<string, unknown> = {}) =>
            prisma.email.create({ data: { leadId: lead.id, campaignId: campaign.id, subject: "Hi", body: "Hi", createdAt: hoursAgo(1), copyProvenance: provenance(check), ...over } });
        const linkedin = (check: MessageCheck | null | undefined, over: Record<string, unknown> = {}) =>
            prisma.message.create({ data: { leadId: lead.id, platform: "LINKEDIN", direction: "OUTBOUND", content: "Hi", status: "sent", createdAt: hoursAgo(1), copyProvenance: provenance(check), ...over } });
        return { id, leadId: lead.id, approval, email, linkedin };
    }

    beforeAll(async () => {
        ({ prisma } = await import("@/lib/db"));
        ({ Prisma: { JsonNull } } = await import("@prisma/client"));
        ({ messageCheckReport } = await import("./messageCheckReport"));
    }, 60_000);

    afterEach(() => { vi.unstubAllEnvs(); });

    afterAll(async () => {
        if (!prisma) return;
        const inTeams = { teamId: { in: teams } };
        await prisma.approvalRequest.deleteMany({ where: inTeams });
        await prisma.email.deleteMany({ where: { campaign: inTeams } });
        await prisma.message.deleteMany({ where: { lead: inTeams } });
        await prisma.lead.deleteMany({ where: inTeams });
        await prisma.campaign.deleteMany({ where: inTeams });
        await prisma.organizationPolicy.deleteMany({ where: { organizationId: { in: teams } } });
        await prisma.user.deleteMany({ where: { id: { in: users } } });
        await prisma.team.deleteMany({ where: { id: { in: teams } } });
    });

    it("counts every message once: a held one by its approval, the rest by the email or LinkedIn message sent", async () => {
        const team = await newTeam();
        await team.approval(held("LENGTH"));
        await team.email(approved(held("LENGTH")));
        await team.approval(held("ASKS_TOO_MUCH"), { channel: "CONNECT" });
        await team.linkedin(approved(held("ASKS_TOO_MUCH")));
        await team.email(passed);
        await team.email(passed, { leadId: null });
        await team.linkedin(held("READS_AS_PITCH"));
        await team.linkedin({ v: 1, verdict: "NO_ANSWER", reasons: ["NO_ANSWER"] });

        expect(await messageCheckReport(team.id, NOW)).toMatchObject({ checked: 6, held: 4 });
    });

    it("leaves out other teams, older messages, messages without a check, and what is not an AI message going out", async () => {
        const team = await newTeam();
        const other = await newTeam();
        await team.email(passed);
        await other.approval(held("LENGTH"));
        await other.email(held("LENGTH"));
        await other.email(held("LENGTH"), { leadId: null });
        await other.linkedin(held("LENGTH"));
        await team.approval(held("LENGTH"), {}, hoursAgo(DAYS_30 + 1));
        await team.email(held("LENGTH"), { createdAt: hoursAgo(DAYS_30 + 1) });
        await team.linkedin(held("LENGTH"), { createdAt: hoursAgo(DAYS_30 + 1) });
        for (const none of [undefined, null]) {
            await team.approval(none);
            await team.email(none);
            await team.linkedin(none);
        }
        await team.approval(held("LENGTH"), { copyProvenance: null });
        await team.email(undefined, { copyProvenance: JsonNull });
        await team.linkedin(undefined, { copyProvenance: JsonNull });
        await team.approval(held("LENGTH"), {}, hoursAgo(1), "SEND_EMAIL_DRAFT");
        await team.linkedin(held("LENGTH"), { direction: "INBOUND" });

        expect(await messageCheckReport(team.id, NOW)).toMatchObject({ checked: 1, held: 0, reasons: [], samples: [] });
    });

    it("still counts a message from just inside the 30 days, whatever the database's time zone", async () => {
        const team = await newTeam();
        await team.approval(passed, {}, hoursAgo(DAYS_30 - 1));
        await team.email(passed, { createdAt: hoursAgo(DAYS_30 - 1) });
        await team.linkedin(passed, { createdAt: hoursAgo(DAYS_30 - 1) });

        expect((await messageCheckReport(team.id, NOW)).checked).toBe(3);
    });

    it("counts a message without an answer as held, and the reasons, largest first", async () => {
        const team = await newTeam();
        await team.approval(held("INVENTS_FACT", "READS_AS_PITCH"));
        await team.email(held("READS_AS_PITCH"));
        await team.linkedin(held("LENGTH", "READS_AS_PITCH", "INVENTS_FACT"));
        await team.email({ v: 1, verdict: "NO_ANSWER", reasons: ["NO_ANSWER"] });

        expect((await messageCheckReport(team.id, NOW)).reasons).toEqual([
            { reason: "READS_AS_PITCH", count: 3 },
            { reason: "INVENTS_FACT", count: 2 },
            { reason: "LENGTH", count: 1 },
            { reason: "NO_ANSWER", count: 1 },
        ]);
    });

    it("shows the newest ten held messages as plain text", async () => {
        const team = await newTeam();
        await team.email(passed, { createdAt: hoursAgo(1) });
        // Nothing for a person to judge: only the second check was missing.
        await team.email({ v: 1, verdict: "NO_ANSWER", reasons: ["NO_ANSWER"] }, { createdAt: hoursAgo(1) });
        await team.approval(held("LENGTH"), { channel: "MESSAGE", subject: undefined, body: "Hi Asha,\n\n  quick question" }, hoursAgo(2));
        await team.email(held("INVENTS_FACT", "LENGTH"), { subject: "Hello", body: `<p>Hi&nbsp;<b>Asha</b>,</p>\n<p>${"word ".repeat(100)}</p>`, createdAt: hoursAgo(3) });
        await team.linkedin(held("ASKS_TOO_MUCH"), { content: "Can we meet?", createdAt: hoursAgo(4) });
        await team.email(held("LENGTH"), { leadId: null, createdAt: hoursAgo(5) });
        // What is left of an email once its lead is deleted: counted, but there is nothing to read.
        await team.email(held("LENGTH"), { leadId: null, subject: "", body: "", createdAt: hoursAgo(5) });
        for (let hour = 6; hour <= 12; hour++) await team.approval(held("LENGTH"), { body: `Number ${hour}` }, hoursAgo(hour));

        const { held: count, samples } = await messageCheckReport(team.id, NOW);
        expect(count).toBe(13);
        expect(samples).toHaveLength(10);
        expect(samples[0]).toEqual({ leadId: team.leadId, name: "Asha Rao", channel: "LINKEDIN", subject: null, text: "Hi Asha, quick question", reasons: ["LENGTH"], at: hoursAgo(2).toISOString() });
        expect(samples[1]).toMatchObject({ channel: "EMAIL", subject: "Hello", reasons: ["INVENTS_FACT", "LENGTH"], at: hoursAgo(3).toISOString() });
        expect(samples[1]!.text).toHaveLength(280);
        expect(samples[1]!.text).toMatch(/^Hi Asha , word word/);
        expect(samples[2]).toMatchObject({ leadId: team.leadId, name: "Asha Rao", channel: "LINKEDIN", subject: null, text: "Can we meet?", at: hoursAgo(4).toISOString() });
        expect(samples[3]).toMatchObject({ leadId: null, name: null, channel: "EMAIL" });
        expect(samples.slice(4).map((sample) => sample.text)).toEqual([6, 7, 8, 9, 10, 11].map((hour) => `Number ${hour}`));
    });

    it("says whether the switch is on, off when the team has no settings yet, and whether the second check is set up", async () => {
        const [none, off, on] = [await newTeam(), await newTeam(false), await newTeam(true)];
        vi.stubEnv("JEV_API_KEY", "");
        expect(await messageCheckReport(none.id, NOW)).toEqual({ checksOn: false, ready: false, checked: 0, held: 0, reasons: [], samples: [] });
        vi.stubEnv("JEV_API_KEY", "key");
        expect(await messageCheckReport(off.id, NOW)).toMatchObject({ checksOn: false, ready: true });
        expect(await messageCheckReport(on.id, NOW)).toMatchObject({ checksOn: true, ready: true });
    });
});
