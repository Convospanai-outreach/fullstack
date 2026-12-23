import { logger } from "@/lib/logger";
import { decryptCredential, encryptCredential } from "@/lib/security/credentialVault";

/**
 * Reads the search terms people typed into Google when the user's own website came up (Search Console).
 * Nothing is stored: Google's short-lived access goes back to the browser encrypted, only for the few
 * minutes between choosing a website and choosing terms.
 *
 * Its Google client must be in its own Google Cloud project, not the one of GOOGLE_CLIENT_ID. Google combines
 * a person's grants per project, across clients: the mailbox flow asks for include_granted_scopes and stores its
 * token, so in a shared project a saved mailbox token could also open Search Console.
 */

const SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
const SITES_URL = "https://www.googleapis.com/webmasters/v3/sites";
const SEALED_FOR_MS = 15 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
// Shared by every Google call in one request: the web proxy gives up after 15 seconds.
const GOOGLE_BUDGET_MS = 12_000;
const MAX_TERMS = 50;
const MAX_TERM_LENGTH = 100;
export const SITE_PATTERN = /^(https?:|sc-domain:)/;

/** Its message is safe to show to the user. */
export class GoogleTermsError extends Error {}

type Owner = { teamId: string; userId: string };
export type SearchTerm = { term: string; clicks: number; impressions: number };

function googleApp() {
    const id = process.env["GOOGLE_SEARCH_CLIENT_ID"];
    const secret = process.env["GOOGLE_SEARCH_CLIENT_SECRET"];
    const redirect = process.env["GOOGLE_SEARCH_REDIRECT_URI"];
    return id && secret && redirect ? { id, secret, redirect } : null;
}

/** Google's sign-in address, or null while the feature is not set up on this server. */
export function googleTermsAuthUrl(): string | null {
    const app = googleApp();
    if (!app) return null;
    const params = new URLSearchParams({
        client_id: app.id,
        redirect_uri: app.redirect,
        response_type: "code",
        scope: SCOPE,
        access_type: "online", // no lasting access
        prompt: "select_account",
    });
    return `https://accounts.google.com/o/oauth2/v2/auth?${params}`;
}

/** Calls Google. A failure logs only Google's error name: the request and its reply can hold secrets. */
async function askGoogle(url: string, init: RequestInit, signal: AbortSignal): Promise<any> {
    try {
        const res = await fetch(url, { ...init, signal });
        const body: any = await res.json().catch(() => ({}));
        if (res.ok) return body;
        const reason = typeof body.error === "string" ? body.error : body.error?.errors?.[0]?.reason || body.error?.status;
        throw new Error(`Google answered ${res.status} ${reason || ""}`);
    } catch (err) {
        logger.warn(`Google search terms: ${err instanceof Error ? err.message : "request failed"}`);
        throw new GoogleTermsError("Google did not answer as expected. Connect again, or type your keywords.");
    }
}

/** The Google token inside `sealed`, if it was sealed for this person and team and is still fresh. */
async function unseal(sealed: string, owner: Owner): Promise<string | null> {
    try {
        const { teamId, userId, token, expires } = JSON.parse((await decryptCredential(JSON.parse(sealed))) ?? "null");
        return teamId === owner.teamId && userId === owner.userId && expires > Date.now() ? token : null;
    } catch {
        return null; // changed or made up
    }
}

export async function connectGoogleSearch(code: string, owner: Owner): Promise<{ sites: string[]; sealed: string }> {
    const app = googleApp();
    if (!app) throw new GoogleTermsError("Google sign-in is not set up yet. Type your keywords.");
    const signal = AbortSignal.timeout(GOOGLE_BUDGET_MS);

    const { access_token: token, scope } = await askGoogle("https://oauth2.googleapis.com/token", {
        method: "POST",
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({
            code,
            client_id: app.id,
            client_secret: app.secret,
            redirect_uri: app.redirect,
            grant_type: "authorization_code",
        }),
    }, signal);
    if (!String(scope).split(" ").includes(SCOPE)) {
        throw new GoogleTermsError("Google sign-in worked, but access to Search Console was not allowed. Connect again and allow it.");
    }

    const { siteEntry = [] } = await askGoogle(SITES_URL, { headers: { Authorization: `Bearer ${token}` } }, signal);
    const sites = (siteEntry as { siteUrl: string; permissionLevel: string }[])
        .filter((s) => s.permissionLevel !== "siteUnverifiedUser" && SITE_PATTERN.test(s.siteUrl))
        .map((s) => s.siteUrl);
    const sealed = JSON.stringify(await encryptCredential(JSON.stringify({ ...owner, token, expires: Date.now() + SEALED_FOR_MS })));
    return { sites, sealed };
}

export async function readSearchTerms(sealed: string, site: string, owner: Owner): Promise<SearchTerm[]> {
    const token = await unseal(sealed, owner);
    if (!token) throw new GoogleTermsError("The Google sign-in has expired. Connect again.");

    const day = (ms: number) => new Date(ms).toISOString().slice(0, 10);
    const { rows = [] } = await askGoogle(`${SITES_URL}/${encodeURIComponent(site)}/searchAnalytics/query`, {
        method: "POST",
        headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ startDate: day(Date.now() - 90 * DAY_MS), endDate: day(Date.now()), dimensions: ["query"], rowLimit: 1000 }),
    }, AbortSignal.timeout(GOOGLE_BUDGET_MS));

    // Google sorts by clicks and leaves ties in any order; on a quiet site nearly everything is a tie.
    return (rows as { keys: string[]; clicks: number; impressions: number }[])
        .map((r) => ({ term: r.keys[0] ?? "", clicks: r.clicks, impressions: r.impressions }))
        // The keywords box separates keywords with commas, so a term holding one cannot be a keyword.
        .filter((t) => t.term && t.term.length <= MAX_TERM_LENGTH && !t.term.includes(","))
        .sort((a, b) => b.clicks - a.clicks || b.impressions - a.impressions)
        .slice(0, MAX_TERMS);
}
