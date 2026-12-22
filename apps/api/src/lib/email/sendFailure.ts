/**
 * A failed send is either provably not delivered, or unknown (the provider may still have it).
 * Only a provable NOT_SENT may be handed to another sender; UNKNOWN must never be, or the lead gets two emails.
 */
export type SendFailureKind = "NOT_SENT" | "UNKNOWN";

export function canFallback(kind: SendFailureKind): boolean {
    return kind === "NOT_SENT";
}

// SMTP stages before any message data is sent: a failure here means the server never took the message.
const PRE_DATA_COMMANDS = new Set(["CONN", "EHLO", "HELO", "STARTTLS", "MAIL FROM", "RCPT TO"]);
const NEVER_SENT_CODES = new Set(["EAUTH", "EENVELOPE", "ECONNREFUSED", "EDNS", "ENOTFOUND", "ETLS"]);

// nodemailer errors carry `code`, `command` (the SMTP stage) and `responseCode` (the server's reply).
export function classifySmtpFailure(err: unknown): SendFailureKind {
    const e = (err ?? {}) as { code?: unknown; command?: unknown; responseCode?: unknown };
    const code = typeof e.code === "string" ? e.code : "";
    const command = typeof e.command === "string" ? e.command.toUpperCase() : "";
    if (NEVER_SENT_CODES.has(code)) return "NOT_SENT";
    if (PRE_DATA_COMMANDS.has(command) || command.startsWith("AUTH")) return "NOT_SENT";
    // The server answered the message itself with an error: it refused it, so nothing was delivered.
    if (command === "DATA" && typeof e.responseCode === "number" && e.responseCode >= 400) return "NOT_SENT";
    // A timeout or dropped socket during or after the data, or an error with no stage, may follow acceptance.
    return "UNKNOWN";
}
