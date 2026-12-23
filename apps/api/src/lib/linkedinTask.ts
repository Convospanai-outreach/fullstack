import { prisma } from "@/lib/db";

const LABELS = { CONNECT: "Send connection request", MESSAGE: "Send message" };

// Nothing on the server sends on LinkedIn (puppeteerRunner only reads profiles), so the person does it from a task.
export async function createLinkedInTask(input: {
    // Set by a queued job, so a second run of it makes no second task.
    id?: string | undefined;
    teamId: string;
    userId: string;
    lead: { id: string; fullName?: string | null };
    profileUrl: string;
    action: keyof typeof LABELS;
    message?: string | undefined;
}) {
    const label = LABELS[input.action];
    await prisma.task.createMany({
        data: [{
            ...(input.id ? { id: input.id } : {}),
            teamId: input.teamId,
            userId: input.userId,
            leadId: input.lead.id,
            title: `LinkedIn: ${label} to ${input.lead.fullName || input.profileUrl}`,
            description: `${label}: ${input.profileUrl}${input.message ? `\n\nSuggested message:\n\n${input.message}` : ""}`,
        }],
        skipDuplicates: true,
    });
}
