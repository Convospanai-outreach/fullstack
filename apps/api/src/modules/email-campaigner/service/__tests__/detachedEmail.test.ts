import { beforeEach, describe, expect, it, vi } from "vitest";
import { recordDetachedFeedback } from "../detachedEmail";

const tx = {
    email: { update: vi.fn() },
    emailEvent: { findFirst: vi.fn() },
    suppressionEntry: { upsert: vi.fn(), updateMany: vi.fn() },
};
const record = (extra: { kind: "bounce" | "reply"; from?: string; body?: string; headers?: Record<string, string> }) =>
    recordDetachedFeedback(tx as any, { teamId: "team-1", emailId: "email-1", trackingId: "token-1", source: "IMAP_SYNC", ...extra });
const suppressed = () => tx.suppressionEntry.upsert.mock.calls.map(([arg]) => [arg.create.email, arg.create.reason]);

describe("mail about a deleted lead's email", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        tx.emailEvent.findFirst.mockResolvedValue({ payload: { recipient: "gone@example.com" } });
    });

    it("counts a bounce and suppresses the address it went to", async () => {
        await record({ kind: "bounce", from: "mailer-daemon@example.net" });
        expect(tx.email.update).toHaveBeenCalledWith({ where: { id: "email-1" }, data: expect.objectContaining({ status: "bounced" }) });
        expect(suppressed()).toEqual([["gone@example.com", "BOUNCE"]]);
    });

    it("suppresses both addresses when the reply asks to stop", async () => {
        await record({ kind: "reply", from: "Alias@example.com", body: "unsubscribe" });
        expect(suppressed()).toEqual([["gone@example.com", "OPT_OUT"], ["alias@example.com", "OPT_OUT"]]);
    });

    it("does not read an automatic reply as a request to stop", async () => {
        await record({ kind: "reply", from: "gone@example.com", body: "unsubscribe", headers: { "Auto-Submitted": "auto-replied" } });
        expect(tx.suppressionEntry.upsert).not.toHaveBeenCalled();
    });

    it("relabels an earlier bounce entry when the reply asks to stop, and not for another bounce", async () => {
        await record({ kind: "bounce" });
        expect(tx.suppressionEntry.updateMany).not.toHaveBeenCalled();

        await record({ kind: "reply", from: "gone@example.com", body: "unsubscribe" });
        expect(tx.suppressionEntry.updateMany).toHaveBeenCalledWith({
            where: { teamId: "team-1", email: "gone@example.com", reason: "BOUNCE" },
            data: { reason: "OPT_OUT", source: "IMAP_SYNC" },
        });
    });

    it("counts any other reply without suppressing", async () => {
        await record({ kind: "reply", from: "gone@example.com", body: "Thanks, send me the details." });
        expect(tx.email.update).toHaveBeenCalled();
        expect(tx.suppressionEntry.upsert).not.toHaveBeenCalled();
    });
});
