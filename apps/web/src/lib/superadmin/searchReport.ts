import { createSign } from "node:crypto";

// Monthly search report for the superadmin panel: Search Console (clicks, impressions, CTR, position,
// top queries and pages) and GA4 (sessions, users, sign_up / generate_lead) for the last full month
// compared with the month before. Read-only; uses a Google service account added as a user on both.
//
// Env:
//   SEARCH_REPORT_GOOGLE_SA_JSON  service-account key JSON (client_email + private_key)
//   SEARCH_REPORT_GSC_SITE        Search Console property, default "sc-domain:craftmyfunnel.live"
//   SEARCH_REPORT_GA4_PROPERTY    GA4 numeric property id (optional; GA4 part is skipped without it)

const SCOPES = "https://www.googleapis.com/auth/webmasters.readonly https://www.googleapis.com/auth/analytics.readonly";
const TOKEN_URL = "https://oauth2.googleapis.com/token";

export type MonthRange = { label: string; start: string; end: string };
// position is null when Search Console has no data for the month (there is no position 0).
export type SearchTotals = { clicks: number; impressions: number; ctr: number; position: number | null };
export type Row = { key: string; clicks: number; impressions: number; position: number };
export type Ga4Totals = { sessions: number; users: number; signUps: number; leads: number };

export type SearchReport =
    | { connected: false; reason: string }
    | {
          connected: true;
          month: MonthRange;
          previous: MonthRange;
          search: { current: SearchTotals; previous: SearchTotals; topQueries: Row[]; topPages: Row[] } | { error: string };
          analytics: { current: Ga4Totals; previous: Ga4Totals } | { error: string } | null;
          generatedAt: string;
      };

const iso = (d: Date) => d.toISOString().slice(0, 10);

/** The last full calendar month (UTC) before `now`, and the month before it. */
export function reportMonths(now: Date): { month: MonthRange; previous: MonthRange } {
    const range = (monthsBack: number): MonthRange => {
        const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthsBack, 1));
        const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthsBack + 1, 0));
        return { label: start.toLocaleString("en-US", { month: "long", year: "numeric", timeZone: "UTC" }), start: iso(start), end: iso(end) };
    };
    return { month: range(1), previous: range(2) };
}

type ServiceAccount = { client_email: string; private_key: string };

function readServiceAccount(): ServiceAccount | null {
    const raw = process.env["SEARCH_REPORT_GOOGLE_SA_JSON"];
    if (!raw) return null;
    try {
        const parsed = JSON.parse(raw) as Partial<ServiceAccount>;
        return parsed.client_email && parsed.private_key ? { client_email: parsed.client_email, private_key: parsed.private_key } : null;
    } catch {
        return null;
    }
}

const b64url = (value: string | Buffer) => Buffer.from(value).toString("base64url");

async function accessToken(account: ServiceAccount): Promise<string> {
    const now = Math.floor(Date.now() / 1000);
    const unsigned = `${b64url(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64url(JSON.stringify({ iss: account.client_email, scope: SCOPES, aud: TOKEN_URL, iat: now, exp: now + 3600 }))}`;
    const signature = createSign("RSA-SHA256").update(unsigned).sign(account.private_key);
    const response = await fetch(TOKEN_URL, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${unsigned}.${b64url(signature)}` }),
    });
    if (!response.ok) throw new Error(`Google sign-in failed (${response.status})`);
    return ((await response.json()) as { access_token: string }).access_token;
}

async function postJson<T>(url: string, token: string, body: unknown): Promise<T> {
    const response = await fetch(url, { method: "POST", headers: { authorization: `Bearer ${token}`, "content-type": "application/json" }, body: JSON.stringify(body) });
    if (!response.ok) throw new Error(`Google API returned ${response.status}`);
    return (await response.json()) as T;
}

type GscRow = { keys?: string[]; clicks: number; impressions: number; ctr: number; position: number };

async function searchConsole(token: string, month: MonthRange, previous: MonthRange) {
    const site = process.env["SEARCH_REPORT_GSC_SITE"] || "sc-domain:craftmyfunnel.live";
    const url = `https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(site)}/searchAnalytics/query`;
    const query = (range: MonthRange, dimensions: string[], rowLimit: number) =>
        postJson<{ rows?: GscRow[] }>(url, token, { startDate: range.start, endDate: range.end, dimensions, rowLimit }).then((r) => r.rows ?? []);
    const totals = (rows: GscRow[]): SearchTotals => {
        const row = rows[0];
        return row ? { clicks: row.clicks, impressions: row.impressions, ctr: row.ctr, position: row.position } : { clicks: 0, impressions: 0, ctr: 0, position: null };
    };
    const toRows = (rows: GscRow[]): Row[] => rows.map((r) => ({ key: r.keys?.[0] ?? "", clicks: r.clicks, impressions: r.impressions, position: r.position }));
    const [current, prior, queries, pages] = await Promise.all([
        query(month, [], 1),
        query(previous, [], 1),
        query(month, ["query"], 10),
        query(month, ["page"], 10),
    ]);
    return { current: totals(current), previous: totals(prior), topQueries: toRows(queries), topPages: toRows(pages) };
}

type Ga4Response = { rows?: { dimensionValues?: { value: string }[]; metricValues: { value: string }[] }[] };

async function analytics(token: string, property: string, month: MonthRange, previous: MonthRange) {
    const url = `https://analyticsdata.googleapis.com/v1beta/properties/${encodeURIComponent(property)}:runReport`;
    const read = async (range: MonthRange): Promise<Ga4Totals> => {
        const dateRanges = [{ startDate: range.start, endDate: range.end }];
        const [totals, events] = await Promise.all([
            postJson<Ga4Response>(url, token, { dateRanges, metrics: [{ name: "sessions" }, { name: "totalUsers" }] }),
            postJson<Ga4Response>(url, token, {
                dateRanges,
                dimensions: [{ name: "eventName" }],
                metrics: [{ name: "eventCount" }],
                dimensionFilter: { filter: { fieldName: "eventName", inListFilter: { values: ["sign_up", "generate_lead"] } } },
            }),
        ]);
        const metric = (i: number) => Number(totals.rows?.[0]?.metricValues[i]?.value ?? 0);
        const event = (name: string) => Number(events.rows?.find((r) => r.dimensionValues?.[0]?.value === name)?.metricValues[0]?.value ?? 0);
        return { sessions: metric(0), users: metric(1), signUps: event("sign_up"), leads: event("generate_lead") };
    };
    const [current, prior] = await Promise.all([read(month), read(previous)]);
    return { current, previous: prior };
}

const failure = (error: unknown) => ({ error: error instanceof Error ? error.message : "Request failed" });

export async function buildSearchReport(now = new Date()): Promise<SearchReport> {
    const account = readServiceAccount();
    if (!account) return { connected: false, reason: "No Google service account is configured on the server." };
    const { month, previous } = reportMonths(now);
    let token: string;
    try {
        token = await accessToken(account);
    } catch (error) {
        return { connected: false, reason: failure(error).error };
    }
    const property = process.env["SEARCH_REPORT_GA4_PROPERTY"];
    const [search, ga4] = await Promise.all([
        searchConsole(token, month, previous).catch(failure),
        property ? analytics(token, property, month, previous).catch(failure) : Promise.resolve(null),
    ]);
    return { connected: true, month, previous, search, analytics: ga4, generatedAt: now.toISOString() };
}
