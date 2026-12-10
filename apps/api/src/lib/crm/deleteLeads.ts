import { prisma } from "@/lib/db";

// LeadDataSource -> Lead is ON DELETE RESTRICT, so the provenance rows go first, in
// the same transaction. The leads are locked first, so a provenance row written
// mid-delete cannot slip in between. Team-scoped; `count` is the leads removed.
export async function deleteLeads(teamId: string, ids: string[]) {
    const [, , deleted] = await prisma.$transaction([
        prisma.$queryRaw`SELECT "id" FROM "Lead" WHERE "id" = ANY(${ids}) AND "teamId" = ${teamId} FOR UPDATE`,
        prisma.leadDataSource.deleteMany({ where: { leadId: { in: ids }, lead: { teamId } } }),
        prisma.lead.deleteMany({ where: { id: { in: ids }, teamId } }),
    ]);
    return deleted;
}
