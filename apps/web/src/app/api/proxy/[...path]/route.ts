import { NextRequest, NextResponse } from "next/server";
import { createHmac } from "crypto";
import { getToken } from "next-auth/jwt";
import { buildInternalAuthHeaders } from "@/lib/internalAuthHeaders";

const INTERNAL_API_ORIGIN =
    process.env["API_INTERNAL_ORIGIN"] ||
    process.env["API_BASE_URL"] ||
    "http://localhost:3001";

// "Web-owned" targets live in this same Next.js process, so self-fetching
// through the public hostname is pure overhead - and on this deployment it's
// actively broken, because that round-trip goes back out through Cloudflare,
// which treats the server's own non-browser fetch as bot traffic and resets
// the connection (surfacing here as a 502 PROXY_UPSTREAM_UNAVAILABLE).
// Loopback to the port this same process is already listening on instead.
// On Vercel no process listens on loopback, so there the app's public address is the only way back in.
const selfOrigin = (req: NextRequest) =>
    process.env["VERCEL"] === "1" ? req.nextUrl.origin : `http://127.0.0.1:${process.env["PORT"] || "3000"}`;

// Every dashboard XHR forwards through here to the upstream API. With no timeout,
// a slow/stuck upstream leg hangs the browser request indefinitely (roadmap
// B-05). Bound the time-to-response-headers to 15s; the timer is cleared once the
// upstream responds, so a legitimately long response body still streams through.
const PROXY_TIMEOUT_MS = 15_000;
// The website scan reads up to 6 pages and then calls the model, and a drip playbook draft writes
// several emails with the model, so both take longer than 15s. "Draft with AI" (campaigns/{id}/draft-email)
// writes and reviews an email with the model too.
const SLOW_PROXY_TIMEOUT_MS = 90_000;
const SLOW_PROXY_PATHS = new Set(["setup/scan", "drip-playbooks/draft", "netjana/find-emails", "netjana/leads", "netjana/signals"]);
const timeoutFor = (pathParts: string[] = []) => {
    const draftEmail = pathParts[0] === "campaigns" && pathParts.length === 3 && pathParts[2] === "draft-email";
    return draftEmail || SLOW_PROXY_PATHS.has(pathParts.join("/")) ? SLOW_PROXY_TIMEOUT_MS : PROXY_TIMEOUT_MS;
};

// The proxy buffers each request body before forwarding it, so without a cap one request could make
// this process hold any amount of memory. 20 MiB is the largest body a proxied route takes: the JSON
// form of upload/csv (MAX_JSON_UPLOAD_BYTES in app/api/upload/csv/route.ts).
export const MAX_PROXY_BODY_BYTES = 20 * 1024 * 1024;

// Null when the body is over the cap, counted as it arrives: Content-Length can be missing or wrong.
async function readCappedBody(req: NextRequest): Promise<Uint8Array<ArrayBuffer> | null> {
    if (Number(req.headers.get("content-length")) > MAX_PROXY_BODY_BYTES) return null;
    if (!req.body) return new Uint8Array(0);
    const reader = req.body.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > MAX_PROXY_BODY_BYTES) {
            await reader.cancel();
            return null;
        }
        chunks.push(value);
    }
    const body = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) {
        body.set(chunk, offset);
        offset += chunk.byteLength;
    }
    return body;
}

const STRIPPED_UPSTREAM_RESPONSE_HEADERS = new Set([
    "connection",
    "keep-alive",
    "proxy-authenticate",
    "proxy-authorization",
    "te",
    "trailer",
    "transfer-encoding",
    "upgrade",
    "content-encoding",
    "content-length",
    "alt-svc",
    // Internal marker the apps/api Fastify adapter uses to pick its streaming
    // path; it should never reach the browser.
    "x-stream-body",
]);

function sanitizeUpstreamResponseHeaders(upstreamHeaders: Headers) {
    const headers = new Headers();

    upstreamHeaders.forEach((value, key) => {
        if (STRIPPED_UPSTREAM_RESPONSE_HEADERS.has(key.toLowerCase())) {
            return;
        }
        headers.set(key, value);
    });

    return headers;
}


function getTargetUrl(req: NextRequest, pathParts: string[] | undefined): URL {
    if (!pathParts || pathParts.length === 0) {
        throw new Error("Proxy path is required");
    }

    if (!/^https?:\/\//.test(INTERNAL_API_ORIGIN)) {
        throw new Error("API_INTERNAL_ORIGIN must be an absolute URL");
    }

    const normalizedPath = pathParts.join("/");
    const target = new URL(`/${normalizedPath}${req.nextUrl.search}`, INTERNAL_API_ORIGIN);

    // A path starting with a second slash would be read as another host.
    if (target.origin !== new URL(INTERNAL_API_ORIGIN).origin) {
        throw new Error("Invalid proxy target");
    }

    // Guard against accidental recursive proxy loops.
    if (target.origin === req.nextUrl.origin && target.pathname.startsWith("/api/proxy")) {
        throw new Error("Invalid proxy target: recursive proxy detected");
    }

    return target;
}

const WEB_OWNED_API_ROOTS = new Set([
    "approvals",
    "campaigns",
    "contact",
    "extension",
    "health",
    "help",
    "invitations",
    "invite-requests",
    "metrics",
    "register",
    "studio",
    "support",
]);

// `settings`, `admin`, `dashboard`, `upload`, `integrations`, `email`, `leads`, and
// `webhooks` only have SOME of their paths implemented under apps/web/src/app/api/** -
// the rest are apps/api-only routes (settings/sso, admin/ai-config, dashboard/stats,
// upload/pdf, integrations/google/domain-checks, email/send, leads/bulk,
// webhooks/razorpay, etc). Whole-root matching like WEB_OWNED_API_ROOTS above would
// redirect those apps/api-only paths to a nonexistent apps/web route (a 404) instead
// of proxying them upstream, so these need path-level matching instead. `workflows` has
// zero apps/web routes at all (the whole builder lives in apps/api), so it's
// intentionally absent from both sets.
// "org-chart" is also apps/api-only (routes/leads/org-chart/route.ts) - without this,
// /leads/org-chart gets misclassified as /leads/[id] with id="org-chart" and served
// (wrongly, 404) by apps/web's own /api/leads/[id] route instead of being proxied.
const LEADS_RESERVED_SEGMENTS = new Set(["bulk", "export", "import", "org-chart", "workflow"]);

// The campaigns root is web-owned (WEB_OWNED_API_ROOTS) except these /campaigns/[id]/<segment> routes,
// which exist only in apps/api. Sent to apps/web they would hit a nonexistent route and 404.
const CAMPAIGNS_API_SEGMENTS = new Set([
    "workflow",
    "governance",
    "approvals",
    "draft-email",
    "score-draft",
]);

export function isApiOnlyCampaignPath(pathParts: string[]): boolean {
    return pathParts[0] === "campaigns" && pathParts.length === 3 && CAMPAIGNS_API_SEGMENTS.has(pathParts[2] || "");
}

export function isWebOwnedPath(pathParts: string[]): boolean {
    const [root, second, third] = pathParts;

    if (root === "settings") {
        // Only apps/web/src/app/api/settings/{branding,hidden-features} exist; everything
        // else (sso, guardrails, crm, governance, audit, keys, webhooks, ...) is apps/api-only.
        return second === "branding" || second === "hidden-features";
    }

    if (root === "admin") {
        // Only apps/web/src/app/api/admin/{cms,invites,users} exist; everything else
        // (ai-config, audit, health, observability, rate-limits, usage, client-errors,
        // super, ...) is apps/api-only.
        return second === "cms" || second === "invites" || second === "users";
    }

    if (root === "dashboard") {
        // Only apps/web/src/app/api/dashboard/{funnel,summary} exist; everything else
        // (activities, analytics, briefing, campaigns, stats) is apps/api-only.
        return second === "funnel" || second === "summary";
    }

    if (root === "upload") {
        // Only apps/web/src/app/api/upload/csv exists; upload/pdf is apps/api-only.
        return second === "csv";
    }

    if (root === "integrations") {
        // apps/api has no routes at all under integrations/{fbl,microsoft,smtp,resend} - those
        // are entirely web-owned. Under integrations/google, apps/api owns domain-checks,
        // mailboxes/sync, and pubsub; apps/web owns oauth/{start,callback} and the base
        // mailboxes endpoint.
        // The one exception: {smtp,resend}/domain-checks (DNS readiness for the sending domain) are apps/api routes.
        if (second === "smtp" || second === "resend") return third !== "domain-checks";
        if (second === "fbl" || second === "microsoft") return true;
        if (second === "google") {
            if (third === "oauth") return true;
            if (third === "mailboxes") return pathParts.length === 3; // base only, not mailboxes/sync
            return false;
        }
        return false;
    }

    if (root === "email") {
        // Only the public, unauthenticated one-click unsubscribe link is web-owned;
        // send/compose/track/verify all live in apps/api.
        return second === "unsubscribe";
    }

    if (root === "leads") {
        if (pathParts.length === 1) return true; // GET/POST /leads (list, create)
        if (pathParts.length === 2) return !LEADS_RESERVED_SEGMENTS.has(second || ""); // /leads/[id], not /leads/bulk|export|import
        if (pathParts.length === 3) return third === "timeline"; // /leads/[id]/timeline
        return false; // /leads/[id]/{action,enrich,identity,journey,...} - apps/api-only
    }

    // "webhooks" has zero apps/web routes now (Clerk's webhook was the only one) - all
    // webhook receivers (razorpay, etc.) forward to apps/api, same as "workflows".

    return false;
}

// apps/api routes that only the web server itself may call (see apps/api/src/lib/internalOnlyRoutes.ts).
// This proxy signs forwarded requests with the browser's session, so it must not relay them at all.
const INTERNAL_ONLY_PROXY_PATHS = ["email/send-verification", "email/verification-token", "email/verify-token"];

export function isInternalOnlyProxyPath(pathParts: string[]): boolean {
    // Compare what the API's router will see: the URL as it is sent, then percent-decoded.
    let sent = new URL(`http://proxy/${pathParts.join("/")}`).pathname;
    for (let pass = 0, previous = ""; previous !== sent; pass++) {
        // Real paths are encoded once or twice. Deeper than that is refused: each pass reads the whole path.
        if (pass > 3) return true;
        previous = sent;
        sent = sent.replace(/%([0-9a-f]{2})/gi, (_, hex: string) => String.fromCharCode(parseInt(hex, 16)));
    }
    const joined = sent.replace(/\\/g, "/").split("/").filter(Boolean).join("/").toLowerCase();
    return INTERNAL_ONLY_PROXY_PATHS.some((p) => joined === p || joined.startsWith(`${p}/`));
}

function getWebOwnedApiUrl(req: NextRequest, pathParts: string[]): URL | null {
    if (!pathParts || pathParts.length === 0) return null;
    const root = pathParts[0] || "";

    if (root === "auth") {
        const authPath = pathParts.slice(1).join("/");
        return new URL(`/api/auth/${authPath}${req.nextUrl.search}`, selfOrigin(req));
    }

    if (root === "orchestrator") {
        // orchestrator/swarm/* is handled by Fastify API upstream; only local orchestrator/run is web-owned
        if (pathParts[1] !== "swarm") {
            const apiPath = pathParts.join("/");
            return new URL(`/api/${apiPath}${req.nextUrl.search}`, selfOrigin(req));
        }
        return null;
    }

    if (isApiOnlyCampaignPath(pathParts)) return null;

    if (WEB_OWNED_API_ROOTS.has(root) || isWebOwnedPath(pathParts)) {
        const apiPath = pathParts.join("/");
        return new URL(`/api/${apiPath}${req.nextUrl.search}`, selfOrigin(req));
    }

    return null;
}

async function addInternalAuthHeaders(req: NextRequest, headers: Headers, method: string, target: URL) {
    const secret = process.env["NEXTAUTH_SECRET"];
    if (!secret) return;

    const token = await getToken({ req, secret });
    const userId = typeof token?.sub === "string"
        ? token.sub
        : typeof token?.["id"] === "string"
            ? token["id"]
            : "";

    if (!userId) return;

    const email = typeof token?.email === "string" ? token.email : "";
    const role = typeof token?.["enterpriseRole"] === "string" ? token["enterpriseRole"] : "";
    const signed = buildInternalAuthHeaders({ secret, userId, email, role, method, path: target.pathname });
    for (const [name, value] of Object.entries(signed)) {
        headers.set(name, value);
    }
}

async function forwardRequest(req: NextRequest, pathParts: string[] | undefined) {
    const startedAt = Date.now();
    try {
        if (!pathParts || pathParts.length === 0) {
            throw new Error("Proxy path is required");
        }

        if (isInternalOnlyProxyPath(pathParts)) {
            return NextResponse.json({ error: "Not found" }, { status: 404 });
        }

        const webOwnedTarget = getWebOwnedApiUrl(req, pathParts);
        const target = webOwnedTarget ?? getTargetUrl(req, pathParts);
        const headers = new Headers(req.headers);

        headers.delete("host");
        headers.delete("connection");
        headers.delete("content-length");

        if (webOwnedTarget) {
            // This is a self-fetch back into this same Next.js server (e.g.
            // /api/proxy/auth/* relaying to /api/auth/*), which re-enters proxy.ts's
            // middleware and would otherwise be rate-limited a second time for what
            // is really one logical client request. Sign a short-lived marker the
            // middleware can recognize and skip rate-limiting for.
            const secret = process.env["NEXTAUTH_SECRET"];
            if (secret) {
                const timestamp = String(Date.now());
                const signature = createHmac("sha256", secret).update(`relay.${timestamp}`).digest("hex");
                headers.set("x-craftmyfunnel-internal-relay", `${timestamp}.${signature}`);
            }
        } else {
            await addInternalAuthHeaders(req, headers, req.method, target);
        }

        const method = req.method.toUpperCase();
        const hasBody = method !== "GET" && method !== "HEAD";
        const body = hasBody ? await readCappedBody(req) : null;
        if (hasBody && body === null) {
            return NextResponse.json({ error: "Request body is too large.", code: "PROXY_BODY_TOO_LARGE" }, { status: 413 });
        }

        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), timeoutFor(pathParts));

        const requestInit: RequestInit = {
            method,
            headers,
            redirect: "manual",
            signal: controller.signal,
        };

        if (body !== null) {
            requestInit.body = body;
        }

        let upstream: Response;
        try {
            upstream = await fetch(target, requestInit);
        } finally {
            // Headers are in (or the fetch failed) - stop the abort timer so it
            // never cuts off a long-but-live response body mid-stream.
            clearTimeout(timeout);
        }
        const responseHeaders = sanitizeUpstreamResponseHeaders(upstream.headers);

        return new NextResponse(upstream.body, {
            status: upstream.status,
            headers: responseHeaders,
        });
    } catch (error) {
        // The detail (internal origin, config or socket errors) stays in the server log: the browser only
        // needs to know the upstream API did not answer.
        // Path only: the query string can carry OAuth parameters.
        console.error("[proxy] upstream request failed", {
            method: req.method,
            path: req.nextUrl.pathname,
            elapsedMs: Date.now() - startedAt,
            upstream: INTERNAL_API_ORIGIN.replace(/\/\/.*@/, "//[redacted]@"),
            error: error instanceof Error ? error.message : String(error),
        });
        if (error instanceof Error && error.name === "AbortError") {
            return NextResponse.json({
                error: `Upstream API did not respond within ${timeoutFor(pathParts) / 1000}s.`,
                code: "PROXY_UPSTREAM_TIMEOUT",
            }, { status: 504 });
        }
        return NextResponse.json({
            error: "Upstream API is unavailable.",
            code: "PROXY_UPSTREAM_UNAVAILABLE",
        }, { status: 502 });
    }
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
    const resolved = await params;
    return forwardRequest(req, resolved.path);
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
    const resolved = await params;
    return forwardRequest(req, resolved.path);
}

export async function PUT(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
    const resolved = await params;
    return forwardRequest(req, resolved.path);
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
    const resolved = await params;
    return forwardRequest(req, resolved.path);
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
    const resolved = await params;
    return forwardRequest(req, resolved.path);
}

export async function OPTIONS(req: NextRequest, { params }: { params: Promise<{ path: string[] }> }) {
    const resolved = await params;
    return forwardRequest(req, resolved.path);
}
