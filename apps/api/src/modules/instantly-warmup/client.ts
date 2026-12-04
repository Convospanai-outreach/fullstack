// Small Instantly API v2 client, used ONLY for warm-up (never to send campaigns).
// Spec: https://api.instantly.ai/openapi/api_v2.json (docs: https://developer.instantly.ai/).
// Auth is `Authorization: Bearer <api key>`. The key is never logged or put in an error message.

const BASE_URL = "https://api.instantly.ai";
const TIMEOUT_MS = 10_000;
const MAX_ATTEMPTS = 3;

export class InstantlyError extends Error {
    constructor(message: string, readonly status?: number) {
        super(message);
        this.name = "InstantlyError";
    }
}

export interface InstantlyAccount {
    email: string;
    // 1 = warmup active per the spec's warmup_status enum [0, 1, -1, -2, -3]; 0 = off.
    warmupStatus: number | null;
    warmupStartedAt: Date | null;
    warmupScore: number | null;
}

export interface WarmupHealth {
    email: string;
    healthScore: number | null;
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const retryable = (status: number) => status === 429 || status >= 500;

async function request(apiKey: string, method: "GET" | "POST", path: string, body?: unknown): Promise<unknown> {
    let lastError: InstantlyError = new InstantlyError("Instantly request failed");
    for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt++) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
        try {
            const res = await fetch(`${BASE_URL}${path}`, {
                method,
                headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
                signal: controller.signal,
            });
            if (res.ok) return await res.json();
            lastError = new InstantlyError(`Instantly returned HTTP ${res.status}`, res.status);
            if (!retryable(res.status)) throw lastError;
        } catch (error) {
            if (error instanceof InstantlyError && !retryable(error.status ?? 0)) throw error;
            if (!(error instanceof InstantlyError)) {
                lastError = new InstantlyError(error instanceof Error && error.name === "AbortError" ? "Instantly request timed out" : "Instantly request failed");
            }
        } finally {
            clearTimeout(timer);
        }
        if (attempt < MAX_ATTEMPTS) await sleep(500 * 2 ** (attempt - 1));
    }
    throw lastError;
}

const asNumber = (value: unknown): number | null => (typeof value === "number" && Number.isFinite(value) ? value : null);

// GET /api/v2/accounts (scope accounts:read). Pages with the `starting_after` cursor.
// https://api.instantly.ai/openapi/api_v2.json
export async function listAccounts(apiKey: string): Promise<InstantlyAccount[]> {
    const accounts: InstantlyAccount[] = [];
    let cursor: string | undefined;
    for (let page = 0; page < 20; page++) {
        const query = new URLSearchParams({ limit: "100", ...(cursor ? { starting_after: cursor } : {}) });
        const data = (await request(apiKey, "GET", `/api/v2/accounts?${query}`)) as { items?: unknown[]; next_starting_after?: string };
        for (const raw of data.items ?? []) {
            const item = raw as Record<string, unknown>;
            if (typeof item["email"] !== "string") continue;
            const started = typeof item["timestamp_warmup_start"] === "string" ? new Date(item["timestamp_warmup_start"]) : null;
            accounts.push({
                email: item["email"].toLowerCase(),
                warmupStatus: asNumber(item["warmup_status"]),
                warmupStartedAt: started && !Number.isNaN(started.getTime()) ? started : null,
                warmupScore: asNumber(item["stat_warmup_score"]),
            });
        }
        cursor = data.next_starting_after;
        if (!cursor) return accounts;
    }
    // More pages remain. A partial list would report later mailboxes as missing, so fail instead.
    throw new InstantlyError("Instantly account list is longer than the pages this client reads", 0);
}

// POST /api/v2/accounts/warmup/enable with {emails}. It starts a background job, so success here means
// "queued", not "warming"; the sync tick reads the real state back. https://api.instantly.ai/openapi/api_v2.json
export async function enableWarmup(apiKey: string, emails: string[]): Promise<void> {
    await request(apiKey, "POST", "/api/v2/accounts/warmup/enable", { emails });
}

// POST /api/v2/accounts/warmup-analytics with {emails} (scope accounts:read). The per-account
// aggregate_data[email].health_score is the health number. https://api.instantly.ai/openapi/api_v2.json
export async function getWarmupHealth(apiKey: string, emails: string[]): Promise<WarmupHealth[]> {
    if (emails.length === 0) return [];
    const data = (await request(apiKey, "POST", "/api/v2/accounts/warmup-analytics", { emails })) as { aggregate_data?: Record<string, { health_score?: unknown }> };
    return emails.map((email) => ({ email, healthScore: asNumber(data.aggregate_data?.[email]?.health_score) }));
}
