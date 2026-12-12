import { prisma } from "@/lib/db";
import { cookies } from "next/headers";
import { getServerSession } from "next-auth";
import { getToken } from "next-auth/jwt";
import { PrismaAdapter } from "@next-auth/prisma-adapter";
import { NextAuthOptions } from "next-auth";
import { RequestContext } from "@/lib/requestContext";
import { internalAuthPath, verifyInternalAuthHeaders } from "@/lib/internalAuth";

export const authOptions: NextAuthOptions = {
    adapter: PrismaAdapter(prisma as any),
    // No sign-in providers are declared here. `NextAuth()` is never constructed
    // in apps/api: `routes/auth/[...nextauth]/route.ts` proxies every auth
    // request to apps/web, which owns the Google provider. These options exist
    // solely so `getServerSession`/`getToken` can decode the JWT issued by apps/web.
    providers: [],
    callbacks: {
        session: async ({ session, token }) => {
            if (token && session.user) {
                session.user.id = token.id as string;
                session.user.name = token.name ?? null;
                session.user.email = token.email ?? null;
                session.user.image = token.picture ?? null;
                session.user.plan = token.plan;
                session.user.productMode = token.productMode;
                session.user.productSurface = token.productSurface as any;
                session.user.enterpriseRole = token.enterpriseRole;
            }
            return session;
        },
        jwt: async ({ token, user }) => {
            if (user) {
                token.id = user.id;
            }

            if (token.id) {
                try {
                    const { safeGet, safeSet } = await import("@/lib/redis");
                    const cacheKey = `user:context:${token.id}`;

                    // Try cache first
                    const cached = await safeGet(cacheKey);
                    if (cached) {
                        const validated = JSON.parse(cached);
                        token.plan = validated.plan;
                        token.productMode = validated.productMode;
                        token.productSurface = validated.productSurface;
                        token.enterpriseRole = validated.enterpriseRole;
                        return token;
                    }

                    // Cache miss - [P0-3] Combined Prisma Query
                    const userWithContext = await prisma.user.findUnique({
                        where: { id: token.id as string },
                        select: {
                            enterpriseRole: true,
                            subscription: { include: { plan: true } },
                            memberships: {
                                where: { status: "active" },
                                orderBy: { createdAt: "asc" },
                                take: 1,
                                include: { team: { include: { organizationPolicy: true } } }
                            }
                        }
                    });

                    const context = {
                        plan: userWithContext?.subscription?.plan?.name || "FREE",
                        productMode: userWithContext?.memberships[0]?.team?.organizationPolicy?.productMode || "ENTERPRISE_CORE",
                        productSurface: userWithContext?.memberships[0]?.team?.organizationPolicy?.productSurface || "outreach",
                        enterpriseRole: userWithContext?.enterpriseRole || "SALES_USER",
                    };

                    token.plan = context.plan;
                    token.productMode = context.productMode;
                    token.productSurface = context.productSurface;
                    token.enterpriseRole = context.enterpriseRole;

                    // Cache for 5 minutes
                    await safeSet(cacheKey, JSON.stringify(context), 300);

                } catch (error) {
                    console.error("Error fetching user context for JWT:", error);
                    token.plan = "FREE";
                    token.productMode = "ENTERPRISE_CORE";
                    token.productSurface = "outreach";
                    token.enterpriseRole = "SALES_USER";
                }
            }
            return token;
        },
    },
    events: {
        signIn: async (message) => {
            if (message.user.id && message.user.email) {
                try {
                    const { AuditService } = await import("@/modules/audit/auditService");

                    // Fetch user's team for logging context
                    // Oldest active team; a deactivated user can still sign in, so fall back to any.
                    const membership = await prisma.teamMember.findFirst({
                        where: { userId: message.user.id, status: "active" },
                        orderBy: { createdAt: "asc" }
                    }) ?? await prisma.teamMember.findFirst({
                        where: { userId: message.user.id },
                        orderBy: { createdAt: "asc" }
                    });

                    if (membership) {
                        try {
                            await AuditService.log(
                                membership.teamId,
                                message.user.id,
                                "USER_LOGIN",
                                "Auth",
                                message.user.id,
                                { email: message.user.email }
                            );
                        } catch (logError) {
                            console.error("Audit logging failed during login:", logError);
                        }
                    }
                } catch (e) { console.error("Failed to load AuditService during login", e) }
            }
        },
    },
    session: {
        strategy: "jwt"
    },
    pages: {
        signIn: "/login",
    },
};

export async function setupUser(user: { id: string, email: string, name?: string | null }) {
    // Initialize default settings for the user
    await prisma.settings.upsert({
        where: { userId: user.id },
        update: {},
        create: {
            userId: user.id,
            theme: "dark"
        }
    });

    // Create a default team for the user if they don't have one
    const existingMembership = await prisma.teamMember.findFirst({
        where: { userId: user.id }
    });

    if (!existingMembership) {
        const teamName = user.name ? `${user.name}'s Team` : "My Team";
        await prisma.team.create({
            data: {
                name: teamName,
                members: {
                    create: {
                        userId: user.id,
                        email: user.email,
                        role: "owner",
                        status: "active"
                    }
                }
            }
        });
    }
}

export async function getCurrentContext() {
    const request = RequestContext.get()?.request;
    if (request) {
        return getCurrentContextFromRequest(request);
    }

    const session = await getServerSession(authOptions);

    if (!session?.user?.email) {
        return { userId: null, teamId: null };
    }

    const userId = session.user.id;

    // Check for workspace cookie
    const cookieStore = await cookies();
    const workspaceId = cookieStore.get("convo-workspace-id")?.value;

    if (workspaceId) {
        // Verify membership. Status must be checked too: deactivated and
        // invited-but-not-joined rows keep their userId, so matching on
        // userId alone would still grant team context.
        const membership = await prisma.teamMember.findFirst({
            where: {
                userId,
                teamId: workspaceId,
                status: "active"
            }
        });

        if (membership) {
            return { userId, teamId: workspaceId };
        }
    }

    // Fallback: Check if user has multiple teams to avoid silent misrouting
    const memberships = await prisma.teamMember.findMany({
        where: { userId, status: "active" },
        select: { teamId: true },
        take: 2
    });

    if (memberships.length === 0) {
        return { userId, teamId: null };
    }

    if (memberships.length > 1) {
        // [P2-8] Multi-team user but no workspace cookie set - forcing a choice
        const { APIError } = await import("./apiResponse");
        throw new APIError(
            "Multiple teams found. Please specify a workspace in 'convo-workspace-id' cookie.",
            409,
            "WORKSPACE_SELECTION_REQUIRED"
        );
    }

    return { userId, teamId: memberships[0].teamId };
}

function getCookieValue(cookieHeader: string | null, name: string): string | null {
    if (!cookieHeader) return null;

    const parts = cookieHeader.split(";").map((part) => part.trim());
    const entry = parts.find((part) => part.startsWith(`${name}=`));
    if (!entry) return null;

    const value = entry.slice(name.length + 1);
    if (!value) return null;

    try {
        return decodeURIComponent(value);
    } catch {
        return value;
    }
}

function getCookieMap(cookieHeader: string | null): Map<string, string> {
    const cookies = new Map<string, string>();
    if (!cookieHeader) return cookies;

    for (const part of cookieHeader.split(";")) {
        const trimmed = part.trim();
        if (!trimmed) continue;

        const equalsIndex = trimmed.indexOf("=");
        if (equalsIndex <= 0) continue;

        const name = trimmed.slice(0, equalsIndex);
        const rawValue = trimmed.slice(equalsIndex + 1);
        try {
            cookies.set(name, decodeURIComponent(rawValue));
        } catch {
            cookies.set(name, rawValue);
        }
    }

    return cookies;
}

/** The signed-in user behind a request, without choosing a workspace. */
export async function getUserIdFromRequest(req: Request): Promise<string | null> {
    const cookieHeader = req.headers.get("cookie");
    const token = await getToken({
        req: {
            headers: req.headers,
            cookies: getCookieMap(cookieHeader),
        } as any,
        secret: process.env['NEXTAUTH_SECRET'],
    });
    const signedIdentity = verifyInternalAuthHeaders(req.headers, { method: req.method, path: internalAuthPath(req.url) });
    return token?.sub || signedIdentity?.sub || null;
}

export async function getCurrentContextFromRequest(req: Request) {
    const cookieHeader = req.headers.get("cookie");
    const userId = await getUserIdFromRequest(req);

    if (!userId) {
        return { userId: null, teamId: null };
    }

    const workspaceId = getCookieValue(cookieHeader, "convo-workspace-id");

    // MCP grants pin one workspace. If membership changes between token
    // verification and handler execution, never fall back to another team.
    // This marker only restricts resolution; it never authenticates a caller.
    const pinnedWorkspace = req.headers.get("x-cmf-mcp-workspace");
    if (pinnedWorkspace) {
        if (workspaceId !== pinnedWorkspace) return { userId, teamId: null };
        const membership = await prisma.teamMember.findFirst({
            where: { userId, teamId: pinnedWorkspace, status: "active" },
        });
        if (!membership) return { userId, teamId: null };
        return { userId, teamId: pinnedWorkspace };
    }

    if (workspaceId) {
        const membership = await prisma.teamMember.findFirst({
            where: {
                userId,
                teamId: workspaceId,
                status: "active"
            }
        });

        if (membership) {
            return { userId, teamId: workspaceId };
        }
    }

    const memberships = await prisma.teamMember.findMany({
        where: { userId, status: "active" },
        select: { teamId: true },
        take: 2
    });

    if (memberships.length === 0) {
        return { userId, teamId: null };
    }

    if (memberships.length > 1) {
        const { APIError } = await import("./apiResponse");
        throw new APIError(
            "Multiple teams found. Please specify a workspace in 'convo-workspace-id' cookie.",
            409,
            "WORKSPACE_SELECTION_REQUIRED"
        );
    }

    return { userId, teamId: memberships[0].teamId };
}

export const auth = () => getServerSession(authOptions);


