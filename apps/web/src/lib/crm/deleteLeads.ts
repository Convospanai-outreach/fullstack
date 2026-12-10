import { prisma } from "@/lib/db";

// LeadDataSource -> Lead is ON DELETE RESTRICT, so the provenance rows go first, in
// the same transaction. Both deletes are team-scoped; `count` is the leads removed.
export async function deleteLeads(teamId: string, ids: string[]) {
    const [, deleted] = await prisma.$transaction([
        prisma.leadDataSource.deleteMany({ where: { leadId: { in: ids }, lead: { teamId } } }),
        prisma.lead.deleteMany({ where: { id: { in: ids }, teamId } }),
    ]);
    return deleted;
}
