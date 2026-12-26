// An Email row can also be an unsent draft, queued or failed. These are the statuses of mail that went
// out, including what a sent row later turns into (reply, bounce, unsubscribe).
export const SENT_EMAIL_STATUSES = ["sent", "delivered", "opened", "clicked", "replied", "bounced", "complained", "unsubscribed"];
export const SENT_EMAIL_WHERE = { status: { in: SENT_EMAIL_STATUSES } };
