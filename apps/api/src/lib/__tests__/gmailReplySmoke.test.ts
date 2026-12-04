import { describe, expect, it } from "vitest";
import { evaluateHops, type Facts } from "../../../../../scripts/gmail-reply-smoke";

const at = (minute: number) => new Date(Date.UTC(2026, 11, 4, 10, minute));
const good: Facts = {
    provider: "GMAIL_API",
    resendCapture: false,
    imapSyncedAt: null,
    email: { id: "e1", providerId: "<a@example.com>", threadId: "t1", subject: "Hello", createdAt: at(0) },
    event: { id: "ev1", emailId: "e1", processedAt: at(5) },
    message: { id: "m1", content: "Sounds good, send times.", createdAt: at(5) },
    cursor: { lastSyncedAt: at(6), consecutiveFailures: 0, lastError: null },
    enrollments: [{ status: "EXITED", exitReason: "replied" }],
    sentAfterReply: 0,
    classification: { aiClassification: "INTERESTED", aiConfidence: 0.9 },
    classificationJob: { status: "completed" },
    leadStatus: "REPLIED",
    suppressed: false,
};
const results = (facts: Facts, expected: Parameters<typeof evaluateHops>[1]) =>
    Object.fromEntries(evaluateHops(facts, expected).map((h) => [h.hop, h.result]));

describe("gmail reply smoke check", () => {
    it("passes every hop for a healthy normal reply", () => {
        expect(evaluateHops(good, "normal").filter((h) => h.result !== "PASS")).toEqual([]);
    });

    it("reports missing hops when no reply arrived", () => {
        const r = results({ ...good, event: null, message: null, classification: null, classificationJob: null, enrollments: [], leadStatus: "CONTACTED" }, "normal");
        expect(r["Reply stored"]).toBe("MISSING");
        expect(r["REPLY_RECEIVED event stored"]).toBe("MISSING");
        expect(r["Lead not opted out"]).toBe("MISSING");
    });

    it("passes a healthy Resend reply and fails a Resend mailbox that cannot receive", () => {
        // The Resend webhook writes the event with its message and never sets processedAt.
        const resend: Facts = { ...good, provider: "RESEND", resendCapture: true, cursor: null, email: { ...good.email!, providerId: "re_123", threadId: null }, event: { ...good.event!, processedAt: null } };
        expect(evaluateHops(resend, "normal").filter((h) => h.result !== "PASS")).toEqual([]);
        expect(results({ ...resend, resendCapture: false }, "normal")["Reply capture configured"]).toBe("FAIL");
    });

    it("passes a healthy SMTP reply, which has no thread id", () => {
        const smtp: Facts = { ...good, provider: "SMTP", imapSyncedAt: at(6), cursor: null, email: { ...good.email!, threadId: null } };
        expect(evaluateHops(smtp, "normal").filter((h) => h.result !== "PASS")).toEqual([]);
    });

    it("fails when only the subject was stored", () => {
        expect(results({ ...good, message: { ...good.message!, content: "Re: Hello" } }, "normal")["Reply body stored"]).toBe("FAIL");
    });

    it.each(["normal", "stripped"] as const)("fails a %s reply that was classified as out of office", (expected) => {
        const ooo = { ...good, classification: { aiClassification: "OOO", aiConfidence: 0.9 } };
        expect(results(ooo, expected)["Reply classified"]).toBe("FAIL");
        expect(results(ooo, "ooo")["Reply classified"]).toBe("PASS");
    });

    it("requires DNC and a suppression entry for an opt-out", () => {
        const dnc = { ...good, classification: { aiClassification: "DNC", aiConfidence: 1 }, leadStatus: "DNC", suppressed: true };
        expect(results(dnc, "optout")["Opt-out sets DNC"]).toBe("PASS");
        expect(results({ ...dnc, suppressed: false }, "optout")["Opt-out sets DNC"]).toBe("FAIL");
        expect(results(dnc, "normal")["Lead not opted out"]).toBe("FAIL");
    });

    it("fails a send after the reply, and waits while the lead is still enrolled", () => {
        expect(results({ ...good, sentAfterReply: 1 }, "normal")["Sequence stops"]).toBe("FAIL");
        expect(results({ ...good, enrollments: [{ status: "ACTIVE", exitReason: null }] }, "normal")["Sequence stops"]).toBe("MISSING");
    });
});
