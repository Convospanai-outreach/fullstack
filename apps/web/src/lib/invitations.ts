import crypto from "crypto";
import { prisma } from "@/lib/db";
import { sendViaSMTP } from "@/lib/email/smtpClient";
import { SYSTEM_FROM_EMAIL } from "@/lib/systemSender";
import { emailLogoHtml } from "@/lib/brandEmail";
import { UserRole } from "@/types/prisma-safe";

export const INVITE_TTL_MS = 1000 * 60 * 60 * 24 * 7;

export function createInviteToken() {
    return crypto.randomBytes(32).toString("base64url");
}

export function hashInviteToken(token: string) {
    return crypto.createHash("sha256").update(token).digest("hex");
}

export function getAppBaseUrl() {
    return (process.env["NEXTAUTH_URL"] || process.env["APP_URL"] || "http://localhost:3000").replace(/\/$/, "");
}

export function getInviteLink(token: string) {
    return `${getAppBaseUrl()}/accept-invite?token=${encodeURIComponent(token)}`;
}

export const WORKSPACE_ASSIGNABLE_ROLES: UserRole[] = [
    UserRole.ORG_ADMIN,
    UserRole.CMS_EDITOR,
    UserRole.SALES_MANAGER,
    UserRole.SALES_USER,
    UserRole.CALLER,
    UserRole.VIEWER,
    UserRole.COMPLIANCE_OFFICER,
];

export function isAssignableInviteRole(role: string): role is UserRole {
    return WORKSPACE_ASSIGNABLE_ROLES.includes(role as UserRole);
}

export async function maybeSendInviteEmail(email: string, inviteLink: string) {
    const host = process.env["SMTP_HOST"];
    const user = process.env["SMTP_USER"];
    const password = process.env["SMTP_PASSWORD"] || process.env["SMTP_PASS"];
    const fromEmail = process.env["SMTP_FROM_EMAIL"] || SYSTEM_FROM_EMAIL;

    if (!host || !user || !password || !fromEmail) {
        return false;
    }

    const port = Number(process.env["SMTP_PORT"] || 587);
    const secure = (process.env["SMTP_SECURE"] || "").toLowerCase() === "true" || port === 465;
    const fromName = process.env["SMTP_FROM_NAME"] || "CraftMyFunnel";

    const result = await sendViaSMTP({ host, port, secure, user, password, fromName, fromEmail }, {
        to: email,
        subject: "You have been invited to CraftMyFunnel",
        html: `${emailLogoHtml()}<p>You have been invited to join CraftMyFunnel.</p><p><a href="${inviteLink}">Accept your invite</a></p>`
    });

    // The SMTP helper reports failures in its result rather than throwing.
    if (!result.success) console.error("[Invitations] Failed to email invite:", result.error);
    return result.success;
}

export async function findValidInvitation(token: string) {
    const tokenHash = hashInviteToken(token);
    const invitation = await prisma.userInvitation.findUnique({
        where: { tokenHash },
        include: {
            team: { select: { id: true, name: true } },
            invitedBy: { select: { id: true, name: true, email: true } }
        }
    });

    if (!invitation) {
        return { invitation: null, error: "Invalid invitation link." };
    }

    if (invitation.status !== "pending") {
        return { invitation: null, error: `Invitation is ${invitation.status}.` };
    }

    if (invitation.expiresAt <= new Date()) {
        await prisma.userInvitation.update({
            where: { id: invitation.id },
            data: { status: "expired" }
        });
        return { invitation: null, error: "Invitation has expired." };
    }

    return { invitation, error: null };
}
