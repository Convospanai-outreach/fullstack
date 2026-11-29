import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ actor: vi.fn(), build: vi.fn(), findMany: vi.fn(), send: vi.fn() }));
vi.mock("@/lib/superadmin/actor", () => ({ getSuperAdminActor: m.actor }));
vi.mock("@/lib/superadmin/searchReport", () => ({ buildSearchReport: m.build }));
vi.mock("@/lib/db", () => ({ prisma: { user: { findMany: m.findMany } } }));
vi.mock("resend", () => ({ Resend: class { emails = { send: m.send }; } }));

import { renderSearchReportEmail } from "@/lib/superadmin/searchReportEmail";
import { POST } from "./route";

const report = {
    connected: true as const,
    month: { label: "November 2026", start: "2026-11-01", end: "2026-11-30" },
    previous: { label: "October 2026", start: "2026-10-01", end: "2026-10-31" },
    search: {
        current: { clicks: 120, impressions: 4000, ctr: 0.03, position: 18.2 },
        previous: { clicks: 100, impressions: 4000, ctr: 0.025, position: 20 },
        topQueries: [{ key: "<script>ai crm</script>", clicks: 30, impressions: 500, position: 6 }],
        topPages: [{ key: "https://craftmyfunnel.live/", clicks: 50, impressions: 900, position: 4 }],
    },
    analytics: { current: { sessions: 900, users: 700, signUps: 6, leads: 3 }, previous: { sessions: 800, users: 650, signUps: 4, leads: 3 } },
    generatedAt: "2026-12-03T06:00:00.000Z",
};
const post = (auth?: string) => new Request("http://x/api/superadmin/search-report/email", { method: "POST", headers: auth ? { authorization: auth } : {} });

beforeEach(() => {
    vi.clearAllMocks();
    vi.stubEnv("SEARCH_REPORT_CRON_SECRET", "cron-secret");
    vi.stubEnv("RESEND_API_KEY", "re_test");
    m.actor.mockResolvedValue(null);
    m.build.mockResolvedValue(report);
    m.findMany.mockResolvedValue([{ email: "owner@x.test" }, { email: "ops@x.test" }]);
    m.send.mockResolvedValue({ data: { id: "e1" } });
});

afterEach(() => vi.unstubAllEnvs());

describe("monthly search report email", () => {
    it("rejects callers without the cron secret or a superadmin login", async () => {
        expect((await POST(post())).status).toBe(401);
        expect((await POST(post("Bearer wrong"))).status).toBe(401);
        vi.stubEnv("SEARCH_REPORT_CRON_SECRET", "");
        expect((await POST(post("Bearer "))).status).toBe(401);
        expect(m.send).not.toHaveBeenCalled();
    });

    it("emails every superadmin account when called with the cron secret", async () => {
        const res = await POST(post("Bearer cron-secret"));
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ sent: 2, month: "November 2026" });
        expect(m.findMany.mock.calls[0]![0].where).toEqual({ superAdminCredential: { isNot: null } });
        expect(m.send.mock.calls.map(([arg]) => arg.to)).toEqual(["owner@x.test", "ops@x.test"]);
        expect(m.send.mock.calls[0]![0].subject).toBe("Search report for November 2026: 120 clicks from Google");
    });

    it("lets a signed-in superadmin send it by hand", async () => {
        m.actor.mockResolvedValue({ id: "sa1", email: "ops@x.test", enterpriseRole: "SUPER_ADMIN" });
        expect((await POST(post())).status).toBe(200);
    });

    it("sends nothing while Google is not connected", async () => {
        m.build.mockResolvedValue({ connected: false, reason: "No Google service account is configured on the server." });
        const res = await POST(post("Bearer cron-secret"));
        expect(res.status).toBe(409);
        expect(m.send).not.toHaveBeenCalled();
    });

    it("renders changes, escapes query text and links to the panel", () => {
        const email = renderSearchReportEmail(report, "https://app.example/superadmin");
        expect(email.text).toContain("Clicks from Google: 120, up 20% (better)");
        expect(email.text).toContain("Average position: 18.2, down 9% (better)");
        expect(email.text).toContain("Verified sign-ups: 6, up 50% (better)");
        expect(email.html).toContain("&lt;script&gt;ai crm&lt;/script&gt;");
        expect(email.html).not.toContain("<script>");
        expect(email.html).toContain('href="https://app.example/superadmin"');
    });

    it("treats a prior-month zero as zero and a missing position as no data", () => {
        const email = renderSearchReportEmail({
            ...report,
            search: { ...report.search, current: { clicks: 5, impressions: 0, ctr: 0, position: null }, previous: { clicks: 0, impressions: 0, ctr: 0, position: null } },
        }, "https://app.example/superadmin");
        expect(email.text).toContain("Clicks from Google: 5, up from none the month before");
        expect(email.text).toContain("Average position: no data, no data this month");
    });
});
