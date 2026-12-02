// Outcome of the worker's own emails (daily digest, approval reminders) since the process started, reported in its
// heartbeat so an operator can tell "not sent" from "nothing to send" without server access. Numbers only: never an
// address, a subject or an error message.
const stats = { emailSent: 0, emailFailed: 0, lastEmailErrorStatus: 0 };

export function noteEmailSent() {
    stats.emailSent++;
}

/** statusCode: Resend's HTTP status; 0 when Resend gave none; -1 when our own code failed before sending. */
export function noteEmailFailed(statusCode: number | null | undefined) {
    stats.emailFailed++;
    stats.lastEmailErrorStatus = typeof statusCode === "number" ? statusCode : 0;
}

export function emailStats() {
    return { ...stats };
}
