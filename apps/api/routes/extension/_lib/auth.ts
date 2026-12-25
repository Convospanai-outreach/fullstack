import { NextRequest } from "next/server";
import { prisma } from "@/lib/db";

export type ExtensionAuthFailureCode =
  | "MISSING_TOKEN"
  | "LEGACY_IDENTITY_DISABLED"
  | "INVALID_TOKEN"
  | "USER_NOT_FOUND"
  | "ACCOUNT_SUSPENDED"
  | "TOKEN_TEAM_REVOKED"
  | "VIEW_ONLY_MEMBER";

type ExtensionAuthResult =
  | {
      ok: true;
      user: {
        id: string;
        email: string;
        name: string | null;
        memberships: Array<{ teamId: string }>;
      };
      teamIds: string[];
    }
  | {
      ok: false;
      status: number;
      code: ExtensionAuthFailureCode;
      error: string;
    };

function isLegacyFallbackEnabled(): boolean {
  // Backward compatibility is allowed only in non-production when explicitly opted in.
  return process.env.NODE_ENV !== "production" && process.env["EXTENSION_ALLOW_LEGACY_IDENTITY_FALLBACKS"] === "true";
}

function failure(status: number, code: ExtensionAuthFailureCode, error: string): ExtensionAuthResult {
  return { ok: false, status, code, error };
}

function readAuthToken(req: NextRequest): string | null {
  const raw = req.headers.get("authorization");
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.toLowerCase().startsWith("bearer ")) {
    return trimmed.slice(7).trim() || null;
  }
  return trimmed || null;
}

// Who the request is from, and - for a sync token generated in a team - which team it's for.
type ExtensionIdentity = { userId: string; tokenTeamId: string | null };

async function resolveIdentity(req: NextRequest): Promise<ExtensionIdentity | null> {
  const allowLegacyFallbacks = isLegacyFallbackEnabled();
  const explicitUserId = req.headers.get("x-user-id")?.trim();
  const token = readAuthToken(req);
  const isBearerToken = req.headers.get("authorization")?.trim().toLowerCase().startsWith("bearer ") ?? false;

  if (allowLegacyFallbacks && explicitUserId) {
    const directUser = await prisma.user.findUnique({
      where: { id: explicitUserId },
      select: { id: true },
    });
    if (directUser?.id) return { userId: directUser.id, tokenTeamId: null };
  }

  if (!token) {
    return null;
  }

  // Production accepts only opaque, expiring tokens minted via
  // POST /api/extension/token (apps/web, NextAuth-authenticated), stored as Session rows.
  const session = await prisma.session.findUnique({
    where: { sessionToken: token },
    select: { userId: true, expires: true, teamId: true },
  });
  if (session?.userId && session.expires > new Date()) {
    return { userId: session.userId, tokenTeamId: session.teamId ?? null };
  }

  if (!allowLegacyFallbacks) {
    return null;
  }

  // In non-production we only allow legacy direct-id token fallback for non-bearer tokens.
  if (isBearerToken) {
    return null;
  }

  const directUser = await prisma.user.findUnique({
    where: { id: token },
    select: { id: true },
  });
  return directUser?.id ? { userId: directUser.id, tokenTeamId: null } : null;
}

export async function validateExtensionAuth(req: NextRequest): Promise<ExtensionAuthResult> {
  // The per-user sync token is the only credential. Older extension builds also send an
  // x-extension-key header; it is ignored.
  const rawAuth = req.headers.get("authorization");
  const allowLegacyFallbacks = isLegacyFallbackEnabled();
  const explicitUserId = req.headers.get("x-user-id")?.trim();
  const hasToken = Boolean(rawAuth?.trim());

  if (!hasToken && !(allowLegacyFallbacks && explicitUserId)) {
    return failure(401, "MISSING_TOKEN", "Missing authorization token");
  }

  const isBearerToken = rawAuth?.trim().toLowerCase().startsWith("bearer ") ?? false;
  if (!allowLegacyFallbacks && !isBearerToken) {
    return failure(401, "LEGACY_IDENTITY_DISABLED", "Legacy identity fallback is disabled in production");
  }

  const identity = await resolveIdentity(req);
  const userId = identity?.userId;
  if (!userId) {
    const bearerInRequest = rawAuth?.trim().toLowerCase().startsWith("bearer ") ?? false;
    if (!hasToken && allowLegacyFallbacks && explicitUserId) {
      return failure(401, "USER_NOT_FOUND", "User not found");
    }
    return failure(
      401,
      allowLegacyFallbacks || bearerInRequest ? "INVALID_TOKEN" : "LEGACY_IDENTITY_DISABLED",
      allowLegacyFallbacks || bearerInRequest ? "Invalid authorization token" : "Legacy identity fallback is disabled in production"
    );
  }

  const user = await prisma.user.findUnique({
    where: { id: userId },
    select: {
      id: true,
      email: true,
      name: true,
      suspendedAt: true,
      memberships: { where: { status: "active" }, select: { teamId: true, role: true } },
    },
  });

  if (!user) {
    return failure(401, "USER_NOT_FOUND", "User not found");
  }
  // Suspended from the superadmin panel.
  if (user.suspendedAt) {
    return failure(403, "ACCOUNT_SUSPENDED", "Account suspended");
  }

  // A view-only member can read through the extension but not write: a request that changes anything acts
  // only in teams where they are more than a viewer.
  const writes = ["POST", "PUT", "PATCH", "DELETE"].includes(req.method.toUpperCase());
  const actingMemberships = writes ? user.memberships.filter((m) => m.role !== "viewer") : user.memberships;
  if (writes && user.memberships.length > 0 && actingMemberships.length === 0) {
    return failure(403, "VIEW_ONLY_MEMBER", "View-only members can't make changes");
  }
  const teamIds = Array.from(new Set(actingMemberships.map((m) => m.teamId).filter(Boolean)));
  // A sync token generated in a team only ever acts in that team: every route resolves its team
  // from teamIds, so a request naming another team is refused there (TEAM_ACCESS_DENIED), and a
  // user in several teams needs no team picker. The token stops working once the user leaves the team.
  if (identity?.tokenTeamId) {
    if (writes && user.memberships.some((m) => m.teamId === identity.tokenTeamId && m.role === "viewer")) {
      return failure(403, "VIEW_ONLY_MEMBER", "View-only members can't make changes");
    }
    if (!teamIds.includes(identity.tokenTeamId)) {
      return failure(403, "TOKEN_TEAM_REVOKED", "You're no longer in the team this sync token was generated for. Generate a new one in CraftMyFunnel.");
    }
    return { ok: true, user, teamIds: [identity.tokenTeamId] };
  }
  return { ok: true, user, teamIds };
}
