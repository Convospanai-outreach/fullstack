import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { context, permission, limit, warn } = vi.hoisted(() => ({ context: vi.fn(), permission: vi.fn(), limit: vi.fn(), warn: vi.fn() }));
vi.mock("@/lib/auth", () => ({ getCurrentContextFromRequest: context }));
vi.mock("@/lib/permissions", () => ({ TeamRole: { MEMBER: "member" }, checkTeamPermission: permission }));
vi.mock("@/lib/rateLimit", () => ({ checkRateLimit: limit }));
vi.mock("@/lib/internalError", () => ({ internalErrorMessage: () => "Internal server error" }));
vi.mock("@/lib/logger", () => ({ logger: { warn } }));

import { GET, POST } from "./route";

const SCOPE = "https://www.googleapis.com/auth/webmasters.readonly";
const google = vi.fn();
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
const post = async (body: unknown) => {
    const res = await POST(new Request("http://localhost/setup/google-terms", { method: "POST", body: JSON.stringify(body) }) as any);
    return { status: res.status, body: await res.json() };
};
const get = async () => (await GET(new Request("http://localhost/setup/google-terms") as any)).json();

async function connect(sites = [{ siteUrl: "sc-domain:acme.test", permissionLevel: "siteOwner" }]) {
    google.mockResolvedValueOnce(reply({ access_token: "made-up-token", scope: SCOPE })).mockResolvedValueOnce(reply({ siteEntry: sites }));
    return post({ code: "made-up-code" });
}

beforeEach(() => {
    vi.resetAllMocks();
    context.mockResolvedValue({ userId: "user-1", teamId: "team-1" });
    permission.mockResolvedValue(true);
    limit.mockResolvedValue({ allowed: true });
    vi.stubGlobal("fetch", google);
    vi.stubEnv("ENCRYPTION_KEY", "ab".repeat(32));
    vi.stubEnv("GOOGLE_SEARCH_CLIENT_ID", "search-client");
    vi.stubEnv("GOOGLE_SEARCH_CLIENT_SECRET", "made-up-secret");
    vi.stubEnv("GOOGLE_SEARCH_REDIRECT_URI", "https://app.test/setup");
});
afterEach(() => { vi.unstubAllGlobals(); vi.unstubAllEnvs(); vi.useRealTimers(); });

describe("GET /setup/google-terms", () => {
    it("asks Google for read-only Search Console access and nothing lasting", async () => {
        const { searchParams } = new URL((await get()).authUrl);

        expect(Object.fromEntries(searchParams)).toEqual({
            client_id: "search-client", redirect_uri: "https://app.test/setup", response_type: "code",
            scope: SCOPE, access_type: "online", prompt: "select_account",
        });
    });

    it.each(["GOOGLE_SEARCH_CLIENT_ID", "GOOGLE_SEARCH_CLIENT_SECRET", "GOOGLE_SEARCH_REDIRECT_URI"])("is off without %s, even when the mailbox client is set", async (name) => {
        vi.stubEnv(name, "");
        vi.stubEnv("GOOGLE_CLIENT_ID", "mailbox-client");
        vi.stubEnv("GOOGLE_CLIENT_SECRET", "mailbox-secret");

        expect(await get()).toEqual({ authUrl: null });
        expect((await post({ code: "made-up-code" })).status).toBe(422);
        expect(google).not.toHaveBeenCalled();
    });
});

describe("POST /setup/google-terms", () => {
    it("turns away people who are signed out, not in the team, or over the limit", async () => {
        context.mockResolvedValueOnce({});
        expect((await post({ code: "c" })).status).toBe(401);
        permission.mockResolvedValueOnce(false);
        expect((await post({ code: "c" })).status).toBe(403);
        limit.mockResolvedValueOnce({ allowed: false });
        expect((await post({ code: "c" })).status).toBe(429);
        expect(google).not.toHaveBeenCalled();
    });

    it.each([null, {}, { code: "" }, { sealed: "x" }, { sealed: "x", site: ".." }])("rejects %o", async (body) => {
        expect((await post(body)).status).toBe(400);
    });

    it("lists the websites the person may read and keeps the Google token out of the reply", async () => {
        const { status, body } = await connect([
            { siteUrl: "sc-domain:acme.test", permissionLevel: "siteOwner" },
            { siteUrl: "https://not-verified.test/", permissionLevel: "siteUnverifiedUser" },
            { siteUrl: "android-app://com.acme/", permissionLevel: "siteOwner" },
        ]);

        expect(status).toBe(200);
        expect(body.sites).toEqual(["sc-domain:acme.test"]);
        expect(JSON.stringify(body)).not.toContain("made-up-token");
    });

    it("says so when Search Console access was not allowed", async () => {
        google.mockResolvedValueOnce(reply({ access_token: "made-up-token", scope: "openid email" }));
        const { status, body } = await post({ code: "made-up-code" });

        expect(status).toBe(422);
        expect(body.error).toContain("was not allowed");
    });

    it("returns the terms, most clicked then most shown first, without ones that cannot be a keyword", async () => {
        const { body: { sealed } } = await connect();
        const row = (term: string, clicks: number, impressions: number) => ({ keys: [term], clicks, impressions });
        google.mockResolvedValueOnce(reply({ rows: [row("quiet", 0, 2), row("shown", 0, 90), row("clicked", 4, 10), row("a, b", 9, 9), row("x".repeat(101), 9, 9)] }));
        const { status, body } = await post({ sealed, site: "sc-domain:acme.test" });

        expect(status).toBe(200);
        expect(body.terms.map((t: { term: string }) => t.term)).toEqual(["clicked", "shown", "quiet"]);
        const [url, init] = google.mock.calls[2]!;
        expect(url).toBe("https://www.googleapis.com/webmasters/v3/sites/sc-domain%3Aacme.test/searchAnalytics/query");
        expect(init.headers.Authorization).toBe("Bearer made-up-token");
    });

    it("returns no terms for a website Google has none for", async () => {
        const { body: { sealed } } = await connect();
        google.mockResolvedValueOnce(reply({}));

        expect((await post({ sealed, site: "sc-domain:acme.test" })).body).toEqual({ terms: [] });
    });

    it("refuses a sign-in that is another person's, another team's, changed, or older than 15 minutes", async () => {
        vi.useFakeTimers({ toFake: ["Date"] });
        const { body: { sealed } } = await connect();
        const read = async (value = sealed) => (await post({ sealed: value, site: "sc-domain:acme.test" })).body.error;
        const expired = "The Google sign-in has expired. Connect again.";

        context.mockResolvedValueOnce({ userId: "user-2", teamId: "team-1" });
        expect(await read()).toBe(expired);
        context.mockResolvedValueOnce({ userId: "user-1", teamId: "team-2" });
        expect(await read()).toBe(expired);
        const seal = JSON.parse(sealed);
        expect(await read(JSON.stringify({ ...seal, tag: Buffer.alloc(16).toString("base64") }))).toBe(expired);
        for (const madeUp of ["not json", "null", "{}"]) expect(await read(madeUp)).toBe(expired);
        vi.setSystemTime(Date.now() + 15 * 60 * 1000 + 1);
        expect(await read()).toBe(expired);
        expect(google).toHaveBeenCalledTimes(2); // only the two calls that connected
    });

    it("answers 422 when Google fails and logs only Google's error name", async () => {
        google.mockResolvedValueOnce(reply({ error: "invalid_grant", error_description: "made-up-code is bad" }, 401));
        const { status, body } = await post({ code: "made-up-code" });

        expect(status).toBe(422);
        expect(body.error).toContain("Google did not answer as expected");
        expect(warn.mock.calls).toEqual([["Google search terms: Google answered 401 invalid_grant"]]);
    });

    it("gives both sign-in calls one shared time limit, so the web proxy never gives up first", async () => {
        const timeout = vi.spyOn(AbortSignal, "timeout");
        await connect();

        expect(timeout.mock.calls).toEqual([[12_000]]);
        expect(google.mock.calls[0]![1].signal).toBe(google.mock.calls[1]![1].signal);
    });
});
