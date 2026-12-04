import { describe, expect, it } from "vitest";
import { gmailReplyText } from "../replyBody";
import { readOptOut } from "@/lib/optOutReader";
import { toPlainText } from "@/modules/inbox/actionInboxService";

const data = (text: string) => Buffer.from(text, "utf8").toString("base64url");
const part = (mimeType: string, text: string, filename = "") => ({ mimeType, filename, body: { data: data(text) } });
const reading = (payload: unknown) => readOptOut({ body: toPlainText(gmailReplyText(payload)) })?.class ?? null;

describe("gmailReplyText", () => {
    it("prefers the plain text part of a nested multipart reply and skips attachments", () => {
        const payload = {
            mimeType: "multipart/mixed",
            parts: [
                part("text/plain", "attached file", "notes.txt"),
                { mimeType: "multipart/alternative", parts: [part("text/html", "<p>html</p>"), part("text/plain", "stop emailing me")] },
            ],
        };
        expect(gmailReplyText(payload)).toBe("stop emailing me");
        expect(reading(payload)).toBe("OPT_OUT");
    });

    it("returns an empty string when there is no readable part", () => {
        expect(gmailReplyText(undefined)).toBe("");
        expect(gmailReplyText({ mimeType: "text/plain", body: {} })).toBe("");
    });

    // Our own footer says "unsubscribe". Quoted back at us, it must not opt the lead out.
    it.each([
        ["Gmail wrapped attribution", part("text/plain", "Sounds good, send times.\r\n\r\nOn Fri, 4 Dec 2026 at 10:00, Sales Person <\r\nsales@example.com> wrote:\r\n\r\n> Hello\r\n> Unsubscribe: https://example.com/u\r\n")],
        ["Outlook header block without an address", part("text/plain", "Sounds good, send times.\r\n\r\nFrom: Sales Person\r\nSent: Friday, December 4, 2026\r\nTo: Lead\r\nSubject: Hello\r\n\r\nHello\r\nUnsubscribe here\r\n")],
        ["HTML-only Gmail quote", part("text/html", '<div>Sounds good, send times.</div><div class="gmail_quote"><div>On Fri Sales wrote:</div><blockquote>Hello<br>Unsubscribe here</blockquote></div>')],
        ["HTML-only Outlook quote", part("text/html", '<div>Sounds good, send times.</div><div id="appendonsend"></div><hr><div>Hello<br>Unsubscribe here</div>')],
    ])("does not read the quoted footer as an opt-out: %s", (_name, payload) => {
        expect(toPlainText(gmailReplyText(payload))).toContain("Sounds good");
        expect(reading(payload)).not.toBe("OPT_OUT");
    });

    // The model sees the stored text, so the quote must not be part of it at all.
    it("does not keep the quoted thread of a plain text reply", () => {
        const text = ["Send times.", "", "On Fri, Sales wrote:", "> Unsubscribe here", ""].join("\r\n");
        expect(gmailReplyText(part("text/plain", text))).toBe("Send times.");
    });

    it.each([
        ["class", "<div>Send times.</div><div class='gmail_quote'>Unsubscribe here</div>"],
        ["id", "<div>Send times.</div><div id='appendonsend'></div><div>Unsubscribe here</div>"],
    ])("cuts a quote marked with a single-quoted %s attribute", (_name, html) => {
        expect(gmailReplyText(part("text/html", html))).toBe("<div>Send times.</div>");
    });

    it.each([
        ["quoted lines", "On Fri, Sales wrote:\n> Unsubscribe here"],
        ["an Outlook original message block", "-----Original Message-----\nHello\nUnsubscribe here"],
    ])("keeps nothing of a plain text reply that is only %s", (_name, text) => {
        expect(gmailReplyText(part("text/plain", text))).toBe("");
    });

    it("keeps what the sender wrote below prefixed quoted lines", () => {
        const payload = part("text/plain", "On Fri, Sales wrote:\n> Hello\n> Unsubscribe here\n\nstop emailing me");
        expect(gmailReplyText(payload)).toBe("stop emailing me");
        expect(reading(payload)).toBe("OPT_OUT");
    });

    it("keeps an opt-out written above an HTML quote", () => {
        expect(reading(part("text/html", '<div>Please remove me from your list</div><blockquote>Hello</blockquote>'))).toBe("OPT_OUT");
    });
});
