import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { authorizeApiKey } from "@/lib/apiAuth";
import { prisma } from "@/lib/db";
import { parseLimit, parseOffset } from "@/lib/pagination";

// The team's to-do tasks, the same ones the app shows.
export async function GET(req: NextRequest) {
    const authResult = await authorizeApiKey(req, "tasks:read");
    if (!authResult.ok) return authResult.response;
    const auth = authResult.context;

    const { searchParams } = new URL(req.url);
    const limit = parseLimit(searchParams.get("limit"), 10, 100);
    const offset = parseOffset(searchParams.get("offset"));
    const status = searchParams.get("status")?.toUpperCase();
    const priority = searchParams.get("priority")?.toUpperCase();
    const where = { teamId: auth.teamId, ...(status ? { status } : {}), ...(priority ? { priority } : {}) };

    const [tasks, total] = await Promise.all([
        prisma.task.findMany({ where, take: limit, skip: offset, orderBy: { createdAt: "desc" } }),
        prisma.task.count({ where }),
    ]);

    return NextResponse.json({
        data: tasks,
        meta: { limit, offset, total, hasMore: offset + limit < total },
    });
}

const bodySchema = z.object({
    title: z.string().trim().min(1).max(500),
    description: z.string().max(5000).optional(),
    priority: z.string().toUpperCase().pipe(z.enum(["LOW", "MEDIUM", "HIGH"])).default("MEDIUM"),
    dueDate: z.coerce.date().optional(),
    leadId: z.string().min(1).optional(),
});

export async function POST(req: NextRequest) {
    const authResult = await authorizeApiKey(req, "tasks:write");
    if (!authResult.ok) return authResult.response;
    const auth = authResult.context;

    const { checkApiRateLimit, rateLimitResponse } = await import("@/lib/apiRateLimit");
    const rateLimit = await checkApiRateLimit(auth.teamId);
    if (!rateLimit.success) return rateLimitResponse(rateLimit.resetIn!);

    const body = await req.json().catch(() => null);
    // `goal` is what this endpoint took before it created to-do tasks.
    const parsed = bodySchema.safeParse(body && { ...body, title: body.title ?? body.goal });
    if (!parsed.success) {
        const issue = parsed.error.issues[0];
        return NextResponse.json({ error: issue?.path.length ? `${issue.path.join(".")}: ${issue.message}` : "Invalid JSON body" }, { status: 400 });
    }
    const { title, description, priority, dueDate, leadId } = parsed.data;

    if (leadId) {
        const lead = await prisma.lead.findFirst({ where: { id: leadId, teamId: auth.teamId }, select: { id: true } });
        if (!lead) return NextResponse.json({ error: "Invalid leadId" }, { status: 400 });
    }

    // An API key has no user of its own, and a task needs one.
    const owner = await prisma.teamMember.findFirst({
        where: { teamId: auth.teamId, role: "owner", status: "active", userId: { not: null } },
        orderBy: { createdAt: "asc" },
        select: { userId: true },
    });
    if (!owner?.userId) return NextResponse.json({ error: "This workspace has no active owner to assign the task to" }, { status: 409 });

    const task = await prisma.task.create({
        data: { teamId: auth.teamId, userId: owner.userId, title, description, priority, dueDate, leadId },
    });
    return NextResponse.json(task, { status: 201 });
}
