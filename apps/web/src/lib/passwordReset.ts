import { createHash, randomBytes } from "crypto";
import { prisma } from "@/lib/db";
import { sendViaSMTP } from "@/lib/email/smtpClient";
import { SYSTEM_FROM_EMAIL } from "@/lib/systemSender";
import { emailLogoHtml } from "@/lib/brandEmail";
import { isSsoEnforcedForEmail } from "@/lib/sso/oidc";
import { forgetUserAccess } from "@/lib/userAccess";
import { hashPassword } from "@/lib/passwordAuth";

// Reset links live in the shared VerificationToken table, apart from other links by their identifier.
// Only a hash is stored, so reading the table does not give anyone a working link.
const IDENTIFIER_PREFIX = "password-reset:";
export const RESET_LINK_MINUTES = 60;

const hashToken = (token: string) => createHash("sha256").update(token).digest("hex");

// Only accounts that already sign in with a password: a reset must not add password sign-in to a
// Google, LinkedIn or SSO account.
async function canReset(user: { email: string; password: string | null; suspendedAt: Date | null }) {
    return Boolean(user.password) && !user.suspendedAt && !(await isSsoEnforcedForEmail(user.email));
}

// Emails a one-use link if the address belongs to an account that may reset. Earlier links stop working
// once the new one has been sent.
export async function sendPasswordReset(email: string, now = new Date()): Promise<void> {
    const user = await prisma.user.findUnique({
        where: { email },
        select: { id: true, email: true, firstName: true, name: true, password: true, suspendedAt: true },
    });
    if (!user || !(await canReset(user))) return;

    const identifier = `${IDENTIFIER_PREFIX}${user.id}`;
    const token = randomBytes(32).toString("base64url");
    const expires = new Date(now.getTime() + RESET_LINK_MINUTES * 60 * 1000);
    await prisma.verificationToken.create({ data: { identifier, token: hashToken(token), expires } });

    // The token sits after "#", which browsers do not send to servers, so it stays out of request logs.
    const baseUrl = (process.env["NEXTAUTH_URL"] || "http://localhost:3000").replace(/\/$/, "");
    const url = `${baseUrl}/forgot-password/reset#token=${token}`;
    const name = user.firstName || user.name || "there";
    const safeName = name.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
    const port = Number(process.env["SMTP_PORT"] || 587);
    const result = await sendViaSMTP(
        {
            host: process.env["SMTP_HOST"] || "localhost",
            port,
            secure: (process.env["SMTP_SECURE"] || "").toLowerCase() === "true" || port === 465,
            user: process.env["SMTP_USER"] || "noreply@localhost",
            password: process.env["SMTP_PASSWORD"] || process.env["SMTP_PASS"] || "local",
            fromName: process.env["SMTP_FROM_NAME"] || "CraftMyFunnel",
            fromEmail: process.env["SMTP_FROM_EMAIL"] || SYSTEM_FROM_EMAIL,
        },
        {
            to: user.email,
            subject: "Reset your password",
            html: `${emailLogoHtml()}
                <p>Hi ${safeName},</p>
                <p><a href="${url}">Choose a new password</a></p>
                <p>If the link doesn't work, copy this into your browser:<br>${url}</p>
                <p>The link works once and expires in ${RESET_LINK_MINUTES} minutes. If you didn't ask for it, you can ignore this email.</p>`,
            text: [
                `Hi ${name},`,
                "",
                "Choose a new password:",
                url,
                "",
                `The link works once and expires in ${RESET_LINK_MINUTES} minutes. If you didn't ask for it, you can ignore this email.`,
            ].join("\n"),
        },
    );
    if (!result.success) {
        // Nobody received this link; the one they may already have keeps working.
        await prisma.verificationToken.deleteMany({ where: { token: hashToken(token) } });
        throw new Error(`Password reset email was not sent: ${result.error ?? "unknown error"}`);
    }
    // Only older links, so two requests at once can't remove each other's.
    await prisma.verificationToken.deleteMany({ where: { identifier, expires: { lt: expires } } });
}

/** The account a live reset link belongs to, or null if it is unknown, expired, used, or no longer allowed. */
export async function findResetAccount(token: string, now = new Date()) {
    const row = await prisma.verificationToken.findUnique({ where: { token: hashToken(token) } });
    if (!row?.identifier.startsWith(IDENTIFIER_PREFIX) || row.expires <= now) return null;
    const user = await prisma.user.findUnique({
        where: { id: row.identifier.slice(IDENTIFIER_PREFIX.length) },
        select: { id: true, email: true, password: true, suspendedAt: true, emailVerified: true },
    });
    return user && (await canReset(user)) ? user : null;
}

// Uses up the link, sets the password and ends every session. False if the link was already used or
// the account may no longer reset.
export async function applyPasswordReset(
    token: string,
    user: { id: string; email: string; emailVerified: Date | null },
    password: string,
    now = new Date(),
): Promise<boolean> {
    const passwordHash = await hashPassword(password);
    // Checked again here: hashing and the breach lookup leave time for this to change.
    if (await isSsoEnforcedForEmail(user.email)) return false;
    const done = await prisma.$transaction(async (tx) => {
        const { count } = await tx.verificationToken.deleteMany({
            where: { token: hashToken(token), identifier: `${IDENTIFIER_PREFIX}${user.id}`, expires: { gt: now } },
        });
        if (count !== 1) return false;
        const updated = await tx.user.updateMany({
            // Not if the account was suspended or lost its password since the link was looked up.
            where: { id: user.id, password: { not: null }, suspendedAt: null },
            // Opening the link proves they hold the mailbox, so an unverified account becomes verified.
            data: { password: passwordHash, emailVerified: user.emailVerified ?? now, sessionVersion: { increment: 1 } },
        });
        if (updated.count !== 1) return false;
        // Any other link for this account dies with this one.
        await tx.verificationToken.deleteMany({ where: { identifier: `${IDENTIFIER_PREFIX}${user.id}` } });
        // Browser extension tokens are Session rows, which sessionVersion does not cover.
        await tx.session.deleteMany({ where: { userId: user.id } });
        return true;
    });
    if (done) forgetUserAccess(user.id);
    return done;
}
