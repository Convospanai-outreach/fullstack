import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// The real sequence step, email worker, email service, mailbox selection and Resend library together, against a
// stand-in for Resend that accepts an email and then loses the answer. Tests that mock one of these layers cannot
// see a second copy, because each layer alone looks right.
const db = vi.hoisted(() => {
    const boxes: any[] = [];
    const state = { run: {} as any, emails: [] as any[] };
    const matches = (row: any, where: any): boolean => Object.entries(where ?? {}).every(([key, want]: [string, any]) => {
        if (key === "AND") return want.every((w: any) => matches(row, w));
        if (key === "OR") return want.some((w: any) => matches(row, w));
        const have = row[key] instanceof Date ? row[key].getTime() : row[key];
        if (want instanceof Date) return have === want.getTime();
        if (want && typeof want === "object") {
            return Object.entries(want).every(([op, value]: [string, any]) => have !== null && (op === "lt" ? have < value : op === "lte" ? have <= value : have > value));
        }
        return have === want;
    });
    const write = (row: any, data: any) => {
        for (const [key, value] of Object.entries<any>(data)) {
            if (value === undefined) continue;
            row[key] = value?.increment ? row[key] + value.increment : value?.decrement ? row[key] - value.decrement : value;
        }
    };
    const lead = { id: "lead-1", teamId: "team-1", email: "lead@example.test", status: "NEW", pipelineState: "COLD", source: null, domain: null };
    const campaign = { id: "campaign-1", teamId: "team-1", ownerId: null, aiConfig: null, status: "ACTIVE" };
    const prisma = {
        lead: { findUnique: async () => lead },
        campaign: { findUnique: async () => campaign, update: async () => ({}) },
        team: { findUnique: async () => ({ name: "Team", mailingAddress: "1 Road", branding: null, sendSafety: null }) },
        suppressionEntry: { findUnique: async () => null },
        campaignAttachment: { findMany: async () => [] },
        activity: { create: async () => ({}) },
        email: {
            count: async () => 0,
            findFirst: async () => null,
            create: async ({ data }: any) => { state.emails.push(data); return { id: "email-1" }; },
        },
        campaignSequence: {},
        sequenceStep: { findFirst: async () => null, findUnique: async () => null },
        sequenceEdge: { count: async () => 0, findFirst: async () => null },
        sequenceEnrollment: { findUnique: async () => null, update: async () => ({}) },
        sequenceStepRun: {
            findUnique: async () => ({ ...state.run, step: { stepType: "email", subject: "Hi", body: "Following up" }, enrollment: { lead, sequence: {}, campaign } }),
            findFirst: async () => null,
            update: async ({ data }: any) => write(state.run, data),
        },
        connectedMailbox: {
            findMany: async ({ where }: any) => boxes.filter((b) => matches(b, where)).sort((a, b) => a.sentToday - b.sentToday || a.lastSentAt - b.lastSentAt),
            findFirst: async ({ where }: any) => boxes.find((b) => matches(b, where)) ?? null,
            updateMany: async ({ where, data }: any) => {
                const hit = boxes.filter((b) => matches(b, where));
                hit.forEach((b) => write(b, data));
                return { count: hit.length };
            },
        },
    };
    return { boxes, state, prisma };
});
vi.mock("@/lib/db", () => ({ prisma: db.prisma }));
vi.mock("@/lib/security/credentialVault", () => ({ decryptCredential: async (stored: any) => stored.key, encryptCredential: vi.fn() }));
vi.mock("@/modules/governance/lawfulBasis", () => ({ checkSendGate: async () => ({ allowed: true }) }));
vi.mock("@/modules/lead-check/leadGate", () => ({ leadGate: async () => ({ go: true }) }));
vi.mock("@/lib/accountReplyCooldown", () => ({ accountReplyHoldUntil: async () => null }));
vi.mock("@/modules/instantly-warmup/service", () => ({ warmupHoldForMailbox: async () => null }));
vi.mock("@/lib/crm/leadStageTransitions", () => ({ advanceLeadAfterEmailSent: vi.fn() }));
const settle = vi.hoisted(() => vi.fn());
vi.mock("@/modules/governance/messageApproval", async (actual) => ({
    ...(await actual<typeof import("@/modules/governance/messageApproval")>()),
    resolveApprovedMessage: async () => ({ state: "ready", subject: "Hi", body: "Body" }),
    settleMessageApproval: settle,
}));

import { handleEmailSend } from "@/workers/handlers/email-worker";
import { SequenceService } from "../sequenceService";

const HOUR = 3_600_000;
const start = Date.parse("2026-12-22T10:00:00Z");
let clock = start;
let answersToLose = 0;
let requests = 0;
const delivered: string[] = [];
const known = new Map<string, { body: string; id: string; at: number }>();

// https://resend.com/docs/dashboard/emails/idempotency-keys: per account and for 24 hours, a known key returns the
// first result, or a 409 when the content differs.
async function resend(_url: string, init: any) {
    requests++;
    const headers = new Headers(init.headers);
    const key = `${headers.get("Authorization")} ${headers.get("Idempotency-Key")}`;
    let first = known.get(key);
    if (first && clock - first.at >= 24 * HOUR) first = undefined;
    if (first && first.body !== init.body) {
        return new Response(JSON.stringify({ name: "invalid_idempotent_request", statusCode: 409, message: "x" }), { status: 409 });
    }
    if (!first) {
        delivered.push(JSON.parse(init.body).from);
        first = { body: init.body, id: `message-${delivered.length}`, at: clock };
        known.set(key, first);
    }
    if (answersToLose-- > 0) throw new TypeError("fetch failed");
    return new Response(JSON.stringify({ id: first.id }), { status: 200 });
}

function mailboxes(...ids: string[]) {
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    db.boxes.splice(0, db.boxes.length, ...ids.map((id) => ({
        id, teamId: "team-1", provider: "RESEND", status: "CONNECTED", email: `${id}@team.test`, displayName: id, metadata: null, encryptedAccessToken: { key: `re_${id}` },
        dailyLimit: 50, isWarmingUp: false, warmupDay: 0, sentToday: 3, sentTodayDate: today, lastSentAt: new Date(Date.now() - HOUR), minDelaySeconds: 0, assignedUserId: null,
        updatedAt: new Date(0), team: { sendSafety: null },
    })));
}

beforeEach(() => {
    clock = start; requests = 0; delivered.length = 0; known.clear(); settle.mockClear(); db.state.emails.length = 0;
    vi.stubEnv("NEXTAUTH_SECRET", "secret");
    vi.stubEnv("NEXT_PUBLIC_APP_URL", "https://app.test");
    vi.stubGlobal("fetch", resend);
    vi.spyOn(console, "error").mockImplementation(() => {});
    // The wait before a repeat passes at once.
    vi.spyOn(globalThis, "setTimeout").mockImplementation(((done: () => void) => setImmediate(done)) as any);
});
afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); vi.unstubAllEnvs(); });

describe("a sequence email", () => {
    const run = (mailboxId: string | null) => {
        db.state.run = { id: "11111111-1111-4111-8111-111111111111", teamId: "team-1", leadId: "lead-1", enrollmentId: "enrollment-1", sequenceStepId: "step-1", campaignId: "campaign-1", mailboxId, attemptCount: 0, failedAt: null };
    };
    // One turn of the sweep: it counts the attempt, then executes.
    const attempt = () => {
        db.state.run.attemptCount++;
        return SequenceService.executeRun({ runId: db.state.run.id, teamId: "team-1", now: new Date(clock) });
    };

    describe.each([["no sender chosen", null], ["a chosen sender", "a"]])("with %s", (_name, chosen) => {
        it.each([1, 2, 3, 6])("arrives once and is marked sent when %i answers are lost", async (lost) => {
            mailboxes("a", "b");
            run(chosen);
            answersToLose = lost;

            do { await attempt(); clock += HOUR; } while (db.state.run.status === "RETRY_SCHEDULED");

            expect(delivered).toHaveLength(1);
            expect(db.state.run).toMatchObject({ status: "SENT", providerMessageId: "message-1" });
            // The links in the delivered copy carry this id, so opens, clicks and unsubscribes are recorded.
            expect(db.state.emails).toEqual([expect.objectContaining({ trackingId: db.state.run.id, mailboxId: "a" })]);
        });

        it("arrives once and is given up when Resend never confirms", async () => {
            mailboxes("a", "b");
            run(chosen);
            answersToLose = Infinity;

            do { await attempt(); clock += HOUR; } while (db.state.run.status === "RETRY_SCHEDULED");

            expect(delivered).toHaveLength(1);
            expect(db.state.run.status).toBe("FAILED");
        });

        it("is not sent again after a wait longer than Resend remembers the key", async () => {
            mailboxes("a", "b");
            run(chosen);
            answersToLose = 2;

            await attempt();
            clock += 25 * HOUR;
            await attempt();

            expect(delivered).toHaveLength(1);
            expect(db.state.run).toMatchObject({ status: "FAILED", errorCode: "EMAIL_UNCONFIRMED" });
        });
    });
});

describe("an approved email", () => {
    const send = () => handleEmailSend({ leadId: "lead-1", campaignId: "campaign-1", teamId: "team-1", approvedMessageId: "approval-1" } as any, "job-1");

    it("arrives once and is marked sent when one answer is lost", async () => {
        mailboxes("a", "b");
        answersToLose = 1;
        await send();
        expect(delivered).toHaveLength(1);
        expect(settle).toHaveBeenCalledExactlyOnceWith("approval-1", "team-1", "SENT", undefined);
    });

    it("arrives once and goes to a person, without Send again, when Resend does not confirm it", async () => {
        mailboxes("a", "b");
        answersToLose = Infinity;
        await send();
        expect(delivered).toHaveLength(1);
        expect(requests).toBe(2);
        expect(settle).toHaveBeenCalledExactlyOnceWith("approval-1", "team-1", "NEEDS_ATTENTION", expect.stringContaining("may have been sent"));
    });
});
