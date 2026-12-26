import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { APIError, handleAPIError } from "@/lib/apiResponse";
import { UserRole } from "@prisma/client";
import { getAdminUser } from "@/lib/admin";
import { dispatchAuditWebhook, writeAuditLog } from "@/lib/governance/audit";

async function getAuditTeamId(actorId: string, targetId?: string) {
    const membership = await prisma.teamMember.findFirst({
        where: targetId ? { OR: [{ userId: actorId }, { userId: targetId }] } : { userId: actorId },
        orderBy: { createdAt: "asc" },
        select: { teamId: true }
    });
    return membership?.teamId || null;
}

function assertCanAssignRole(actorEnterpriseRole: UserRole, nextRole?: string, nextEnterpriseRole?: UserRole) {
    const grantsSystemAdmin = nextEnterpriseRole === UserRole.SYSTEM_ADMIN || nextRole === "admin";
    if (grantsSystemAdmin && actorEnterpriseRole !== UserRole.SYSTEM_ADMIN) {
        throw new APIError("Forbidden: system admin role changes require system admin access", 403, "FORBIDDEN");
    }
}

// GET: List all users (System admin only — this lists every user platform-wide, unscoped by team)
export async function GET() {
    try {
        const admin = await getAdminUser(UserRole.SYSTEM_ADMIN);
        if (!admin) {
            throw new APIError("Forbidden: Admin access required", 403, "FORBIDDEN");
        }

        const users = await prisma.user.findMany({
            orderBy: { createdAt: "desc" },
            omit: { password: true },
            include: {
                memberships: {
                    include: { team: { select: { id: true, name: true } } }
                }
            }
        });

        return NextResponse.json(users);
    } catch (error: any) {
        return handleAPIError(error);
    }
}

// POST: Create a new user (System admin only — creates a user with no team relationship check)
export async function POST(req: Request) {
    try {
        const admin = await getAdminUser(UserRole.SYSTEM_ADMIN);
        if (!admin) {
            throw new APIError("Forbidden: Admin access required", 403, "FORBIDDEN");
        }

        const body = await req.json();
        const { email, name, role, enterpriseRole } = body;

        if (!email) throw new APIError("Email is required", 400, "BAD_REQUEST");

        const existingUser = await prisma.user.findUnique({ where: { email } });
        if (existingUser) throw new APIError("User already exists", 409, "CONFLICT");

        if (role && !["user", "admin"].includes(role)) {
            throw new APIError("Invalid role", 400, "BAD_REQUEST");
        }

        if (enterpriseRole && !Object.values(UserRole).includes(enterpriseRole)) {
            throw new APIError("Invalid enterpriseRole", 400, "BAD_REQUEST");
        }

        const derivedEnterpriseRole =
            enterpriseRole ||
            (role === "admin" ? UserRole.SYSTEM_ADMIN : UserRole.SALES_USER);
        assertCanAssignRole(admin.enterpriseRole, role, derivedEnterpriseRole);

        // A new user has no seat yet, so the audit team can only be the admin's own; resolve it
        // first, since the transaction below may touch only its own client.
        const auditTeamId = await getAuditTeamId(admin.id);
        // The user and the audit row of who created them commit together.
        const { newUser, log, auditParams } = await prisma.$transaction(async (tx) => {
            const created = await tx.user.create({
                data: {
                    email,
                    name,
                    role: role || "user",
                    enterpriseRole: derivedEnterpriseRole,
                },
                omit: { password: true },
            });
            if (!auditTeamId) return { newUser: created, log: null, auditParams: null };
            const params = {
                actorId: admin.id,
                orgId: auditTeamId,
                action: "ADMIN_USER_CREATED",
                entity: "User",
                entityId: created.id,
                metadata: { role: created.role, enterpriseRole: created.enterpriseRole }
            };
            return { newUser: created, log: await writeAuditLog(tx, params), auditParams: params };
        });
        if (log && auditParams) await dispatchAuditWebhook(log, auditParams);

        return NextResponse.json(newUser);
    } catch (error: any) {
        return handleAPIError(error);
    }
}

// PATCH: Update user roles (System admin only — mutates the global enterpriseRole field with no team relationship check)
export async function PATCH(req: Request) {
    try {
        const admin = await getAdminUser(UserRole.SYSTEM_ADMIN);
        if (!admin) {
            throw new APIError("Forbidden: Admin access required", 403, "FORBIDDEN");
        }

        const body = await req.json();
        const { id, role, enterpriseRole } = body;

        if (!id) throw new APIError("User id is required", 400, "BAD_REQUEST");

        const data: Record<string, any> = {};
        if (role) {
            if (!["user", "admin"].includes(role)) {
                throw new APIError("Invalid role", 400, "BAD_REQUEST");
            }
            data.role = role;
        }
        if (enterpriseRole) {
            if (!Object.values(UserRole).includes(enterpriseRole)) {
                throw new APIError("Invalid enterpriseRole", 400, "BAD_REQUEST");
            }
            assertCanAssignRole(admin.enterpriseRole, role, enterpriseRole);
            if (id === admin.id && admin.enterpriseRole === UserRole.SYSTEM_ADMIN && enterpriseRole !== UserRole.SYSTEM_ADMIN) {
                throw new APIError("Cannot remove your own system admin access", 400, "SELF_DEMOTION_BLOCKED");
            }
            data.enterpriseRole = enterpriseRole;
        }
        assertCanAssignRole(admin.enterpriseRole, role, data.enterpriseRole);

        if (Object.keys(data).length === 0) {
            throw new APIError("No valid fields to update", 400, "BAD_REQUEST");
        }

        const auditTeamId = await getAuditTeamId(admin.id, id);
        // The role change and its audit row commit together.
        const { updated, log, auditParams } = await prisma.$transaction(async (tx) => {
            const user = await tx.user.update({
                where: { id },
                data,
                omit: { password: true },
            });
            if (!auditTeamId) return { updated: user, log: null, auditParams: null };
            const params = {
                actorId: admin.id,
                orgId: auditTeamId,
                action: "ADMIN_USER_ROLE_UPDATED",
                entity: "User",
                entityId: user.id,
                metadata: { role: data.role, enterpriseRole: data.enterpriseRole }
            };
            return { updated: user, log: await writeAuditLog(tx, params), auditParams: params };
        });
        if (log && auditParams) await dispatchAuditWebhook(log, auditParams);

        return NextResponse.json(updated);
    } catch (error: any) {
        return handleAPIError(error);
    }
}
