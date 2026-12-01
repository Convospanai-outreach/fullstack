import { createHash, createHmac, randomBytes, timingSafeEqual } from "node:crypto";
import { sendViaSMTP } from "@/lib/email/smtpClient";
import { SYSTEM_FROM_EMAIL } from "@/lib/systemSender";
import { emailLogoHtml } from "@/lib/brandEmail";
import { referralsEnabled } from "@/lib/referrals";

// Partner sign-in (AFF-01). Partners are not app users: they sign in with a one-use email link
// and see only their own links' counts. Login links live in the shared VerificationToken table
// under a "partner-login:" identifier, stored as a hash, so a leaked table row cannot sign in.

export const PARTNER_SESSION_COOKIE = "cmf_partner_session";
export const PARTNER_SESSION_MAX_AGE = 7 * 24 * 60 * 60;
const LOGIN_LINK_MINUTES = 15;
const IDENTIFIER_PREFIX = "partner-login:";

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

function sessionKey(): Buffer | null {
    const secret = process.env["NEXTAUTH_SECRET"];
    return secret ? createHmac("sha256", secret).update("partner-session-v1").digest() : null;
}

const sign = (payload: string, key: Buffer) => createHmac("sha256", key).update(payload).digest("base64url");

export function signPartnerSession(partnerId: string, now = new Date()): string | null {
    const key = sessionKey();
    if (!key) return null;
    const payload = `${partnerId}.${now.getTime() + PARTNER_SESSION_MAX_AGE * 1000}`;
    return `${payload}.${sign(payload, key)}`;
}

// The partner id in a session cookie with a good signature that has not expired; null otherwise.
export function readPartnerSession(cookie: string | null | undefined, now = new Date()): string | null {
    const key = sessionKey();
    if (!key || !cookie) return null;
    const parts = cookie.split(".");
    if (parts.length !== 3) return null;
    const [partnerId, expires, given] = parts as [string, string, string];
    const expected = Buffer.from(sign(`${partnerId}.${expires}`, key));
    const actual = Buffer.from(given);
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
    if (!(Number(expires) > now.getTime())) return null;
    return partnerId;
}

// The signed-in partner, only while the switch is on and the partner is still approved, so
// suspending a partner or turning the switch off signs them out at once.
export async function currentPartner(cookie: string | null | undefined, now = new Date()) {
    const partnerId = readPartnerSession(cookie, now);
    if (!partnerId || !(await referralsEnabled())) return null;
    const { prisma } = await import("@/lib/db");
    const partner = await prisma.partner.findUnique({ where: { id: partnerId }, select: { id: true, name: true, status: true } });
    return partner?.status === "approved" ? partner : null;
}

// A new one-use login link for an approved partner; earlier unused links stop working.
export async function createPartnerLoginToken(partnerId: string, now = new Date()): Promise<string> {
    const { prisma } = await import("@/lib/db");
    const identifier = `${IDENTIFIER_PREFIX}${partnerId}`;
    const token = randomBytes(32).toString("base64url");
    await prisma.verificationToken.deleteMany({ where: { identifier } });
    await prisma.verificationToken.create({
        data: { identifier, token: hashToken(token), expires: new Date(now.getTime() + LOGIN_LINK_MINUTES * 60 * 1000) },
    });
    return token;
}

// Uses up a login link and returns its approved partner's id; null if the link is unknown,
// expired, already used, or its partner is no longer approved.
export async function consumePartnerLoginToken(token: string | null | undefined, now = new Date()): Promise<string | null> {
    if (!token || token.length > 200) return null;
    const { prisma } = await import("@/lib/db");
    const hashed = hashToken(token);
    const row = await prisma.verificationToken.findUnique({ where: { token: hashed }, select: { identifier: true } });
    if (!row?.identifier.startsWith(IDENTIFIER_PREFIX)) return null;
    const { count } = await prisma.verificationToken.deleteMany({ where: { token: hashed, expires: { gt: now } } });
    if (count !== 1) return null;
    const partnerId = row.identifier.slice(IDENTIFIER_PREFIX.length);
    if (!(await referralsEnabled())) return null;
    const partner = await prisma.partner.findUnique({ where: { id: partnerId }, select: { status: true } });
    return partner?.status === "approved" ? partnerId : null;
}

export async function sendPartnerLoginEmail(to: string, name: string, token: string): Promise<void> {
    const port = Number(process.env["SMTP_PORT"] || 587);
    const config = {
        host: process.env["SMTP_HOST"] || "localhost",
        user: process.env["SMTP_USER"] || "noreply@localhost",
        password: process.env["SMTP_PASSWORD"] || process.env["SMTP_PASS"] || "local",
        port,
        secure: (process.env["SMTP_SECURE"] || "").toLowerCase() === "true" || port === 465,
        fromName: process.env["SMTP_FROM_NAME"] || "CraftMyFunnel",
        fromEmail: process.env["SMTP_FROM_EMAIL"] || SYSTEM_FROM_EMAIL,
    };
    const baseUrl = (process.env["NEXTAUTH_URL"] || "http://localhost:3000").replace(/\/$/, "");
    const url = `${baseUrl}/partner/verify?token=${encodeURIComponent(token)}`;
    const safeName = (name || "there").replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
    const result = await sendViaSMTP(config, {
        to,
        subject: "Your CraftMyFunnel partner sign-in link",
        html: `${emailLogoHtml()}<p>Hi ${safeName},</p><p><a href="${url}">Sign in to your partner page</a></p><p>Or copy this link into your browser:<br>${url}</p><p>The link works once and expires in ${LOGIN_LINK_MINUTES} minutes. If you didn't ask for it, you can ignore this email.</p>`,
        text: [`Hi ${name || "there"},`, "", "Sign in to your partner page:", url, "", `The link works once and expires in ${LOGIN_LINK_MINUTES} minutes. If you didn't ask for it, you can ignore this email.`].join("\n"),
    });
    if (!result.success) throw new Error(`Partner sign-in email was not sent: ${result.error ?? "unknown error"}`);
}
