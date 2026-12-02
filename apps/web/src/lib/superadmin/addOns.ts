import { sendViaSMTP } from "@/lib/email/smtpClient";
import { SYSTEM_FROM_EMAIL } from "@/lib/systemSender";
import { emailLogoHtml } from "@/lib/brandEmail";

// Ending a paid add-on for one team (AI masking, edge node): notice to its owners and admins, then switch-off. Switching
// masking off sends the team's personal data to AI models as written, so it is never possible without a notice that
// someone was sent and that has run its full time.

export const NOTICE_DAYS = 14;

export const ADD_ONS = ["aiMasking", "edgeNode"] as const;
export type AddOn = (typeof ADD_ONS)[number];

const NAMES: Record<AddOn, string> = {
    aiMasking: "Hide personal data from AI models",
    edgeNode: "Covospan EDGE node",
};
// What the customer must know before the date: what stops, and where their data goes afterwards.
const AFTER: Record<AddOn, string> = {
    aiMasking: "After that, emails, phone numbers, PAN, Aadhaar and names in your workspace are no longer replaced with placeholders before text goes to an AI model.",
    edgeNode: "After that, your node is disconnected. Replies are masked by CraftMyFunnel's own servers instead, which recognise fewer kinds of personal data.",
};

export type AddOnState = { purchased: boolean; on: boolean; endsAt: Date | null };

export class AddOnError extends Error {
    constructor(message: string, readonly status: number) {
        super(message);
    }
}

export async function addOnState(teamId: string): Promise<Record<AddOn, AddOnState>> {
    const { prisma } = await import("@/lib/db");
    const [policy, node] = await Promise.all([
        prisma.organizationPolicy.findUnique({
            where: { organizationId: teamId },
            select: { aiMaskingPurchased: true, maskAiPersonalData: true, aiMaskingEndsAt: true, edgeNodePurchased: true, edgeNodeEndsAt: true },
        }),
        prisma.edgeNode.findUnique({ where: { teamId }, select: { revokedAt: true } }),
    ]);
    return {
        aiMasking: { purchased: policy?.aiMaskingPurchased === true, on: policy?.maskAiPersonalData === true, endsAt: policy?.aiMaskingEndsAt ?? null },
        edgeNode: { purchased: policy?.edgeNodePurchased === true, on: Boolean(node && !node.revokedAt), endsAt: policy?.edgeNodeEndsAt ?? null },
    };
}

const formatDate = (date: Date) =>
    `${date.toLocaleString("en-IN", { timeZone: "Asia/Kolkata", day: "numeric", month: "long", year: "numeric", hour: "numeric", minute: "2-digit" })} IST`;

/** Emails every active owner and admin, and shows it in the app. Returns how many emails were accepted. */
async function tellAdmins(teamId: string, title: string, lines: string[]): Promise<number> {
    const { prisma } = await import("@/lib/db");
    const members = await prisma.teamMember.findMany({
        where: { teamId, status: "active", role: { in: ["owner", "admin"] }, userId: { not: null } },
        select: { user: { select: { id: true, email: true } } },
    });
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
    let emailed = 0;
    for (const { user } of members) {
        if (!user) continue;
        // A service notice, so it does not follow the marketing and digest switches.
        const result = await sendViaSMTP(config, {
            to: user.email,
            subject: title,
            html: emailLogoHtml() + lines.map((line) => `<p>${line.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`)}</p>`).join(""),
            text: lines.join("\n\n"),
        });
        if (result.success) emailed++;
        else console.error("[AddOns] A notice email was not accepted");
        await prisma.notification
            .create({ data: { userId: user.id, type: "billing", message: `${title}: ${lines.join(" ")}`, meta: { kind: "add_on_notice", teamId } } })
            .catch(() => console.error("[AddOns] A notice could not be shown in the app"));
    }
    return emailed;
}

/** Starts the notice. It counts only if at least one owner or admin was emailed; otherwise nothing is left running. */
export async function giveNotice(teamId: string, teamName: string, addOn: AddOn, now = new Date()) {
    const { prisma } = await import("@/lib/db");
    const before = (await addOnState(teamId))[addOn];
    if (!before.purchased && !before.on) throw new AddOnError("This team does not have this add-on.", 409);

    const endsAt = new Date(now.getTime() + NOTICE_DAYS * 24 * 60 * 60 * 1000);
    const field = addOn === "aiMasking" ? "aiMaskingEndsAt" : "edgeNodeEndsAt";
    // Claim before emailing, so a second click never sends a second notice or moves the date.
    const { count } = await prisma.organizationPolicy.updateMany({ where: { organizationId: teamId, [field]: null }, data: { [field]: endsAt } });
    if (count === 0) throw new AddOnError("Notice has already been given.", 409);

    let emailed = 0;
    try {
        emailed = await tellAdmins(teamId, `${NAMES[addOn]} ends on ${formatDate(endsAt)}`, [
            `The paid add-on "${NAMES[addOn]}" for your workspace ${teamName} ends on ${formatDate(endsAt)}.`,
            AFTER[addOn],
            "To keep it, contact us before then: https://craftmyfunnel.live/contact",
        ]);
    } finally {
        if (emailed === 0) await prisma.organizationPolicy.updateMany({ where: { organizationId: teamId, [field]: endsAt }, data: { [field]: null } });
    }
    if (emailed === 0) throw new AddOnError("No notice email was accepted, so the notice has not started. Check the email settings and that the team has an owner or admin.", 502);
    return { endsAt, emailed };
}

/** The customer is keeping it: stops the clock. */
export async function cancelNotice(teamId: string, teamName: string, addOn: AddOn) {
    const { prisma } = await import("@/lib/db");
    const field = addOn === "aiMasking" ? "aiMaskingEndsAt" : "edgeNodeEndsAt";
    const { count } = await prisma.organizationPolicy.updateMany({ where: { organizationId: teamId, [field]: { not: null } }, data: { [field]: null } });
    if (count === 0) throw new AddOnError("There is no notice to cancel.", 409);
    return { emailed: await tellAdmins(teamId, `${NAMES[addOn]} continues`, [`The paid add-on "${NAMES[addOn]}" for your workspace ${teamName} continues. The end date we sent you no longer applies.`]) };
}

/** Takes the add-on away and stops it. Refused until the notice has run out, whatever the caller believes the date is. */
export async function switchOff(teamId: string, teamName: string, addOn: AddOn, now = new Date()) {
    const { prisma } = await import("@/lib/db");
    await prisma.$transaction(async (tx) => {
        const { count } = await tx.organizationPolicy.updateMany(
            addOn === "aiMasking"
                ? { where: { organizationId: teamId, aiMaskingEndsAt: { lte: now } }, data: { aiMaskingPurchased: false, maskAiPersonalData: false, aiMaskingEndsAt: null } }
                : { where: { organizationId: teamId, edgeNodeEndsAt: { lte: now } }, data: { edgeNodePurchased: false, edgeNodeEndsAt: null } }
        );
        if (count === 0) throw new AddOnError("This add-on can be switched off only after its notice has ended.", 409);
        if (addOn === "edgeNode") {
            await tx.edgeNode.updateMany({
                where: { teamId, revokedAt: null },
                data: { status: "REVOKED", revokedAt: now, removalReason: "add_on_ended", vaultState: "LOCKED", sessionTokenHash: null, sessionTokenExpiresAt: null },
            });
        }
    });
    return { emailed: await tellAdmins(teamId, `${NAMES[addOn]} is now off`, [`The paid add-on "${NAMES[addOn]}" for your workspace ${teamName} has ended and is now off.`, AFTER[addOn].replace(/^After that, /, "From now on, "), "To get it back, contact us: https://craftmyfunnel.live/contact"]) };
}
