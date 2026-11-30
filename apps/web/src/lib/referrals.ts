import { createHmac, timingSafeEqual } from "node:crypto";

// Partner referrals (AFF-01). A click on /r/<code> is recorded and the browser gets a signed token
// for that click in a session cookie. When a brand-new user then creates a brand-new workspace,
// the click is credited to that workspace once. Invited teammates and existing users are never
// credited. Nothing here pays anyone; that is a later step.
//
// Only if the visitor agrees (a separate question from analytics, asked on the sign-up page and in
// the site's cookie settings) is the token also kept for up to 60 days in a second cookie. That
// cookie is read only while the agreement still stands, so saying no later stops it at once.

export const REFERRAL_SWITCH = "partner_referrals";
export const REFERRAL_COOKIE = "cmf-ref";
export const REFERRAL_KEPT_COOKIE = "cmf-ref-kept";
// Shared with the marketing site's cookie settings, so it lives on the parent domain and is readable by scripts.
export const REFERRAL_CONSENT_COOKIE = "cmf_ref_consent";
export const REFERRAL_CONSENT_MAX_AGE = 365 * 24 * 60 * 60;
export const REFERRAL_WINDOW_DAYS = 60;
const REFERRAL_WINDOW_MS = REFERRAL_WINDOW_DAYS * 24 * 60 * 60 * 1000;
const CODE_PATTERN = /^[A-Za-z0-9]{6,32}$/;

function signingKey(): string | null {
    const secret = process.env["NEXTAUTH_SECRET"];
    return secret ? createHmac("sha256", secret).update("partner-referral-v1").digest("hex") : null;
}

function signature(payload: string, key: string): string {
    return createHmac("sha256", key).update(payload).digest("base64url");
}

export function signReferralToken(clickId: string, expiresAt: Date): string | null {
    const key = signingKey();
    if (!key) return null;
    const payload = `${clickId}.${expiresAt.getTime()}`;
    return `${payload}.${signature(payload, key)}`;
}

// The click id and expiry in a token with a good signature that has not expired; null otherwise.
export function verifyReferralToken(token: string | null | undefined, now = new Date()): { clickId: string; expiresAt: Date } | null {
    const key = signingKey();
    if (!key || !token) return null;
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [clickId, expires, given] = parts as [string, string, string];
    const expected = Buffer.from(signature(`${clickId}.${expires}`, key));
    const actual = Buffer.from(given);
    if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) return null;
    if (!(Number(expires) > now.getTime())) return null;
    return { clickId, expiresAt: new Date(Number(expires)) };
}

export function readReferralToken(token: string | null | undefined, now = new Date()): string | null {
    return verifyReferralToken(token, now)?.clickId ?? null;
}

// The browser's partner-link token: the session one, else the 60-day one while the visitor's
// agreement to keeping it still stands.
export function referralTokenFromCookies(get: (name: string) => string | undefined): string | undefined {
    return get(REFERRAL_COOKIE) ?? (get(REFERRAL_CONSENT_COOKIE) === "granted" ? get(REFERRAL_KEPT_COOKIE) : undefined);
}

// The parent domain the app and the marketing site share (app.example.com -> example.com), so the
// referral agreement is one setting across both. None for localhost or an IP address.
export function sharedCookieDomain(host: string | null | undefined): string | undefined {
    const name = (host ?? "").split(":")[0]!.toLowerCase();
    if (!name.includes(".") || /^[\d.]+$/.test(name)) return undefined;
    return name.split(".").slice(-2).join(".");
}

export async function referralsEnabled(): Promise<boolean> {
    const { prisma } = await import("@/lib/db");
    const row = await prisma.featureFlag.findUnique({ where: { key: REFERRAL_SWITCH }, select: { isEnabled: true } });
    return row?.isEnabled === true;
}

// Records a click on an active link of an approved partner and returns the token for it.
// Unknown, revoked or suspended links return null and record nothing.
export async function recordReferralClick(code: string, now = new Date()): Promise<string | null> {
    if (!CODE_PATTERN.test(code)) return null;
    const { prisma } = await import("@/lib/db");
    const link = await prisma.partnerLink.findUnique({
        where: { code },
        select: { id: true, status: true, partner: { select: { status: true } } },
    });
    if (!link || link.status !== "active" || link.partner.status !== "approved") return null;
    const expiresAt = new Date(now.getTime() + REFERRAL_WINDOW_MS);
    const click = await prisma.referralClick.create({ data: { linkId: link.id, expiresAt }, select: { id: true } });
    return signReferralToken(click.id, expiresAt);
}

type ClickForBinding = {
    id: string;
    linkId: string;
    expiresAt: Date;
    referral: { id: string } | null;
    link: { status: string; partner: { status: string; email: string } };
};

const clickSelect = {
    id: true,
    linkId: true,
    expiresAt: true,
    referral: { select: { id: true } },
    link: { select: { status: true, partner: { select: { status: true, email: true } } } },
} as const;

// One mailbox, ignoring case and a "+tag" on the local part.
function mailbox(email: string): string {
    const [local = "", domain = ""] = email.trim().toLowerCase().split("@");
    return `${local.split("+")[0]}@${domain}`;
}

// Still able to credit someone: not credited yet, not expired, link active, partner approved.
function live(click: ClickForBinding | null, now: Date): click is ClickForBinding {
    return Boolean(
        click
        && !click.referral
        && click.expiresAt > now
        && click.link.status === "active"
        && click.link.partner.status === "approved",
    );
}

function creditable(click: ClickForBinding | null, email: string, now: Date): click is ClickForBinding {
    return live(click, now) && mailbox(click.link.partner.email) !== mailbox(email);
}

// The click id behind a token that could still credit someone. A stale one (revoked link,
// suspended partner, already credited) must not keep a later partner's link from counting.
export async function liveReferralClickId(token: string | null | undefined, now = new Date()): Promise<string | null> {
    const clickId = readReferralToken(token, now);
    if (!clickId) return null;
    const { prisma } = await import("@/lib/db");
    const click = (await prisma.referralClick.findUnique({ where: { id: clickId }, select: clickSelect })) as ClickForBinding | null;
    return live(click, now) ? click.id : null;
}

// The click id behind a token that could still be credited to a new workspace by this email,
// or null. Used where a request exists (sign-up), before the workspace is created.
export async function usableReferralClickId(token: string | null | undefined, email: string, now = new Date()): Promise<string | null> {
    const clickId = readReferralToken(token, now);
    if (!clickId || !(await referralsEnabled())) return null;
    const { prisma } = await import("@/lib/db");
    const click = (await prisma.referralClick.findUnique({ where: { id: clickId }, select: clickSelect })) as ClickForBinding | null;
    return creditable(click, email, now) ? click.id : null;
}

// Credits a brand-new workspace to the click, inside the transaction that creates it. Re-checks
// everything, because a password sign-up is credited only after the email is verified. A click
// already credited elsewhere is skipped without failing the transaction.
export async function bindTeamReferral(
    tx: any,
    input: { clickId: string | null | undefined; teamId: string; userId: string; email: string },
    now = new Date(),
): Promise<boolean> {
    if (!input.clickId) return false;
    const click = (await tx.referralClick.findUnique({ where: { id: input.clickId }, select: clickSelect })) as ClickForBinding | null;
    if (!creditable(click, input.email, now)) return false;
    const created = await tx.teamReferral.createMany({
        data: [{ teamId: input.teamId, userId: input.userId, linkId: click.linkId, clickId: click.id }],
        skipDuplicates: true,
    });
    return created.count > 0;
}
