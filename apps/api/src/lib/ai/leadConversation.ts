import { prisma } from "@/lib/db";

// The last few LinkedIn and email messages with one lead, oldest first, as plain text for a
// follow-up prompt (OPEN-369). The caller must already have checked that the lead belongs to the
// team. Emails can come from a teammate's mailbox; each line says which channel and direction.
// Empty when nothing is on record (LinkedIn replies are not captured automatically).
const MAX_MESSAGES = 6;
const MAX_CHARS = 500;

function plain(text: string): string {
    const flat = text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    return flat.length > MAX_CHARS ? `${flat.slice(0, MAX_CHARS - 1)}…` : flat;
}

export async function loadLeadConversation(leadId: string): Promise<string> {
    const rows = await prisma.message.findMany({
        where: { leadId, platform: { in: ["LINKEDIN", "EMAIL"] }, status: { in: ["sent", "received"] } },
        orderBy: { createdAt: "desc" },
        take: MAX_MESSAGES,
        select: { direction: true, platform: true, content: true, createdAt: true },
    });
    return rows
        .reverse()
        .map((row) => {
            const channel = row.platform === "LINKEDIN" ? "LinkedIn" : "Email";
            const who = row.direction === "INBOUND" ? "from them" : "from us";
            return `[${row.createdAt.toISOString().slice(0, 10)} ${channel}, ${who}] ${plain(row.content)}`;
        })
        .filter((line) => !line.endsWith("] "))
        .join("\n");
}
