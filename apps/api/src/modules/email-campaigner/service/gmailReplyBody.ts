import { ownReplyText } from "@/lib/optOutReader";

// The readable text of a Gmail API message payload (format=full): the plain text part when there is one,
// otherwise the HTML with the quoted thread cut off. Attachments are skipped.

type GmailPart = { mimeType?: string; filename?: string; body?: { data?: string }; parts?: GmailPart[] };

// Gmail and Outlook mark the quoted thread with these. Quoted text in HTML has no ">" prefix, so once the
// tags are gone our own footer would read as the sender's words.
const HTML_QUOTE_START = /<blockquote\b|<[a-z]+\b[^>]*\b(class="[^"]*gmail_quote|id="(x_)?(appendonsend|divRplyFwdMsg))/i;

function findText(part: GmailPart | undefined, mimeType: string): string {
    if (!part || part.filename) return "";
    if (part.mimeType?.toLowerCase() === mimeType && part.body?.data) return Buffer.from(part.body.data, "base64url").toString("utf8");
    for (const child of part.parts ?? []) {
        const text = findText(child, mimeType);
        if (text) return text;
    }
    return "";
}

export function gmailReplyText(payload: unknown): string {
    const root = payload as GmailPart | undefined;
    const plain = findText(root, "text/plain").trim();
    // Cut the quote here too: the stored text goes to the classifier, and our footer says "unsubscribe".
    if (plain) return ownReplyText(plain).trim() || plain;
    return findText(root, "text/html").split(HTML_QUOTE_START)[0]!.trim();
}
