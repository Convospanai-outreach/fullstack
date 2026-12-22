import { describe, expect, it } from "vitest";
import { canFallback, classifySmtpFailure } from "./sendFailure";

describe("canFallback", () => {
    it("allows a fallback only when nothing was sent", () => {
        expect(canFallback("NOT_SENT")).toBe(true);
        expect(canFallback("UNKNOWN")).toBe(false);
    });
});

describe("classifySmtpFailure", () => {
    it.each([
        [{ code: "ECONNREFUSED", command: "CONN" }],
        [{ code: "ETIMEDOUT", command: "CONN" }],
        [{ code: "EAUTH", command: "AUTH PLAIN", responseCode: 535 }],
        [{ code: "EENVELOPE", command: "RCPT TO", responseCode: 550 }],
        [{ code: "EMESSAGE", command: "DATA", responseCode: 554 }],
    ])("treats %j as not sent", (err) => {
        expect(classifySmtpFailure(err)).toBe("NOT_SENT");
    });

    it.each([
        [{ code: "ETIMEDOUT", command: "DATA" }],
        [{ code: "ESOCKET", command: "DATA" }],
        [{ code: "ECONNRESET" }],
        [new Error("boom")],
        [undefined],
    ])("treats %j as unknown", (err) => {
        expect(classifySmtpFailure(err)).toBe("UNKNOWN");
    });
});
