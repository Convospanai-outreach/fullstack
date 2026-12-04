import { ownReplyText } from "@/lib/optOutReader";

// The sender's own words in an inbound reply: the plain text when there is some, otherwise the HTML, with the
// quoted thread cut off. gmailReplyText reads them from a Gmail API payload (format=full), skipping attachments.

type GmailPart = { mimeType?: string; filename?: string; body?: { data?: string }; parts?: GmailPart[] };

// Every inbound path (Gmail, IMAP, Resend) stores only what the sender wrote: the stored text goes to the
// classifier, and our own footer says "unsubscribe".

// Gmail and Outlook mark the quoted thread with these. Quoted text in HTML has no ">" prefix, so once the
// tags are gone our own footer would read as the sender's words.
const HTML_QUOTE_START = /<blockquote\b|<[a-z]+\b[^>]*\b(class=("[^"]*|'[^']*)gmail_quote|id=["'](x_)?(appendonsend|divRplyFwdMsg))/i;

function findText(part: GmailPart | undefined, mimeType: string): string {
    if (!part || part.filename) return "";
    if (part.mimeType?.toLowerCase() === mimeType && part.body?.data) return Buffer.from(part.body.data, "base64url").toString("utf8");
    for (const child of part.parts ?? []) {
        const text = findText(child, mimeType);
        if (text) return text;
    }
    return "";
}

// Used when nothing is written above the quote. With ">" prefixes the other lines are the sender's (they wrote
// below the quote); without any, everything is quoted and nothing is kept.
function belowPrefixedQuote(plain: string): string {
    if (!/^\s*>/m.test(plain)) return "";
    return plain.split(/\r?\n/).filter((line) => !/^\s*(>|on .{3,120} wrote:?\s*$)/i.test(line)).join("\n").trim();
}

export function replyBodyText(text?: string | null, html?: string | false | null): string {
    const plain = text?.trim();
    if (plain) return ownReplyText(plain).trim() || belowPrefixedQuote(plain);
    return (html || "").split(HTML_QUOTE_START)[0]!.trim();
}

export function gmailReplyText(payload: unknown): string {
    const root = payload as GmailPart | undefined;
    return replyBodyText(findText(root, "text/plain"), findText(root, "text/html"));
}
