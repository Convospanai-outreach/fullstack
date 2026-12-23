import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockPrisma, mockDecryptCredential, mockLogger } = vi.hoisted(() => ({
    mockLogger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() },
    mockPrisma: {
        facebookLeadSource: { findMany: vi.fn(), update: vi.fn() },
        facebookLeadSyncCursor: { upsert: vi.fn(), updateMany: vi.fn(), update: vi.fn() },
        lead: { findFirst: vi.fn(), updateMany: vi.fn(), findUniqueOrThrow: vi.fn(), create: vi.fn() },
        leadActivity: { create: vi.fn() },
    },
    mockDecryptCredential: vi.fn(),
}));

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/logger", () => ({ logger: mockLogger }));
vi.mock("@/lib/security/credentialVault", () => ({ decryptCredential: mockDecryptCredential }));
const { recordCaptureConsent } = vi.hoisted(() => ({ recordCaptureConsent: vi.fn().mockResolvedValue(true) }));
vi.mock("@/modules/governance/captureConsent", () => ({ recordCaptureConsent }));

import { syncDueFacebookLeadSources } from "../facebook-leads-worker";

function jsonResponse(body: unknown, ok = true) {
    return { ok, json: async () => body } as Response;
}

describe("syncDueFacebookLeadSources", () => {
    const originalFetch = global.fetch;

    beforeEach(() => {
        vi.clearAllMocks();
        mockPrisma.facebookLeadSyncCursor.create = vi.fn();
        mockPrisma.leadActivity.create.mockResolvedValue({});
        mockDecryptCredential.mockResolvedValue("page-access-token");
    });

    afterEach(() => {
        global.fetch = originalFetch;
    });

    it("creates a new Lead from a Facebook lead's field_data, tagged with the FACEBOOK_LEADS source", async () => {
        mockPrisma.facebookLeadSource.findMany.mockResolvedValue([
            { id: "source-1", teamId: "team-1", pageId: "page-1", encryptedPageAccessToken: {}, lastError: null },
        ]);
        mockPrisma.facebookLeadSyncCursor.upsert.mockResolvedValue({ id: "cursor-1", lastCreatedTime: null });
        mockPrisma.facebookLeadSyncCursor.updateMany.mockResolvedValue({ count: 1 });
        mockPrisma.lead.findFirst.mockResolvedValue(null);
        mockPrisma.lead.create.mockResolvedValue({ id: "lead-1" });

        const fetchMock = vi.fn()
            .mockResolvedValueOnce(jsonResponse({ data: [{ id: "form-1", name: "Contact Us" }] })) // leadgen_forms
            .mockResolvedValueOnce(
                jsonResponse({
                    data: [
                        {
                            id: "fb-lead-1",
                            created_time: "2026-09-01T00:00:00+0000",
                            field_data: [
                                { name: "email", values: ["lead@example.com"] },
                                { name: "full_name", values: ["Ada Lovelace"] },
                            ],
                        },
                    ],
                })
            ); // leads
        global.fetch = fetchMock as any;

        const results = await syncDueFacebookLeadSources();

        expect(mockPrisma.lead.create).toHaveBeenCalledWith({
            data: expect.objectContaining({ teamId: "team-1", email: "lead@example.com", source: "FACEBOOK_LEADS", status: "NEW" }),
        });
        expect(mockPrisma.leadActivity.create).toHaveBeenCalledWith(
            expect.objectContaining({ data: expect.objectContaining({ leadId: "lead-1", channel: "FACEBOOK_LEADS" }) })
        );
        expect(mockPrisma.facebookLeadSyncCursor.update).toHaveBeenCalledWith(
            expect.objectContaining({ where: { id: "cursor-1" }, data: expect.objectContaining({ status: "IDLE" }) })
        );
        expect(results).toHaveLength(1);
    });

    describe("consent ledger", () => {
        const syncOne = async (fieldData: Array<{ name: string; values: string[] }>) => {
            mockPrisma.facebookLeadSource.findMany.mockResolvedValue([
                { id: "source-1", teamId: "team-1", pageId: "page-1", encryptedPageAccessToken: {}, lastError: null },
            ]);
            mockPrisma.facebookLeadSyncCursor.upsert.mockResolvedValue({ id: "cursor-1", lastCreatedTime: null });
            mockPrisma.facebookLeadSyncCursor.updateMany.mockResolvedValue({ count: 1 });
            mockPrisma.lead.findFirst.mockResolvedValue(null);
            mockPrisma.lead.create.mockResolvedValue({ id: "lead-1", email: fieldData.find((f) => f.name === "email")?.values[0] ?? null });
            global.fetch = vi.fn()
                .mockResolvedValueOnce(jsonResponse({ data: [{ id: "form-1", name: "Contact Us" }] }))
                .mockResolvedValueOnce(jsonResponse({ data: [{ id: "fb-lead-1", created_time: "2026-09-01T00:00:00+0000", field_data: fieldData }] })) as any;
            await syncDueFacebookLeadSources();
        };

        it("records the lead-ad submission as email consent, with the form and Facebook lead as proof", async () => {
            await syncOne([{ name: "email", values: ["lead@example.com"] }]);

            expect(recordCaptureConsent).toHaveBeenCalledTimes(1);
            expect(recordCaptureConsent).toHaveBeenCalledWith(expect.objectContaining({ leadId: "lead-1", userId: null, method: "WEB_FORM", channel: "EMAIL" }));
            const proof = recordCaptureConsent.mock.calls[0]![0].proof as string;
            expect(proof).toContain("form-1");
            expect(proof).toContain("fb-lead-1");
        });

        it("records nothing for a lead that gave only a phone number: no email consent was asked for", async () => {
            await syncOne([{ name: "phone_number", values: ["+919999999999"] }]);

            expect(recordCaptureConsent).not.toHaveBeenCalled();
        });
    });

    describe("ad and campaign details", () => {
        const cursorTime = new Date("2026-08-01T00:00:00Z");
        const adDetails = {
            ad_id: "ad-1", ad_name: "Ad one", adset_id: "set-1", adset_name: "Set one",
            campaign_id: "camp-1", campaign_name: "Campaign one",
        };
        const lead = (n: number, extra: Record<string, string> = {}) => ({
            id: `fb-lead-${n}`, created_time: `2026-09-01T0${n}:00:00+0000`,
            field_data: [{ name: "email", values: [`lead${n}@example.com`] }], ...extra,
        });
        const page = (leads: unknown[], next?: string) => jsonResponse({ data: leads, ...(next ? { paging: { next } } : {}) });
        const graphError = (code: number) => jsonResponse({ error: { code, message: `graph error ${code}` } }, false);
        const nextUrl = "https://graph.facebook.com/v26.0/form-1/leads?after=abc";

        // Each test gets its own source id: the fallback warning is logged once per source per process.
        const run = async (sourceId: string, ...responses: Response[]) => {
            mockPrisma.facebookLeadSource.findMany.mockResolvedValue([
                { id: sourceId, teamId: "team-1", pageId: "page-1", encryptedPageAccessToken: {}, lastError: null },
            ]);
            mockPrisma.facebookLeadSyncCursor.upsert.mockResolvedValue({ id: "cursor-1", lastCreatedTime: cursorTime });
            mockPrisma.facebookLeadSyncCursor.updateMany.mockResolvedValue({ count: 1 });
            mockPrisma.facebookLeadSyncCursor.update.mockResolvedValue({});
            mockPrisma.lead.findFirst.mockResolvedValue(null);
            mockPrisma.lead.create.mockResolvedValue({ id: "lead-1" });
            const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse({ data: [{ id: "form-1" }] }));
            for (const response of responses) fetchMock.mockResolvedValueOnce(response);
            global.fetch = fetchMock as any;
            const results = await syncDueFacebookLeadSources();
            const urls = fetchMock.mock.calls.slice(1).map((call) => new URL(call[0] as string));
            return { results, urls };
        };
        const metadata = () => mockPrisma.leadActivity.create.mock.calls.map((call) => call[0].data.metadata);
        const cursorUpdate = () => mockPrisma.facebookLeadSyncCursor.update.mock.calls[0]![0].data;
        const basic = "created_time,field_data";
        const extended = `${basic},ad_id,ad_name,adset_id,adset_name,campaign_id,campaign_name`;

        it("asks for the ad, ad set and campaign and saves them on the captured activity", async () => {
            const { urls } = await run("s-names", page([lead(1, adDetails)]));

            expect(urls[0]!.searchParams.get("fields")).toBe(extended);
            expect(metadata()).toStrictEqual([{
                formId: "form-1", facebookLeadId: "fb-lead-1",
                adId: "ad-1", adName: "Ad one", adsetId: "set-1", adsetName: "Set one",
                campaignId: "camp-1", campaignName: "Campaign one",
            }]);
        });

        it("saves only the details Meta returned", async () => {
            await run("s-partial", page([lead(1, { ad_id: "ad-1" }), lead(2)]));

            expect(metadata()).toStrictEqual([
                { formId: "form-1", facebookLeadId: "fb-lead-1", adId: "ad-1" },
                { formId: "form-1", facebookLeadId: "fb-lead-2" },
            ]);
        });

        it.each([10, 100, 200, 270, 299])("still imports the lead when Meta refuses the extra fields (code %i)", async (code) => {
            const { results, urls } = await run(`s-refused-${code}`, graphError(code), page([lead(1)]));

            expect(urls.map((url) => url.searchParams.get("fields"))).toEqual([extended, basic]);
            expect(urls[1]!.searchParams.get("filtering")).toBe(urls[0]!.searchParams.get("filtering"));
            expect(urls[1]!.searchParams.get("filtering")).toContain(String(cursorTime.getTime() / 1000));
            expect(mockPrisma.lead.create).toHaveBeenCalledTimes(1);
            expect(results[0]).toMatchObject({ synced: 1 });
            expect(cursorUpdate()).toMatchObject({ status: "IDLE", lastCreatedTime: new Date("2026-09-01T01:00:00+0000") });
        });

        it("starts the form again when a later page is refused, so nothing is lost or imported twice", async () => {
            const { urls } = await run(
                "s-page2",
                page([lead(2, adDetails)], nextUrl), graphError(200),
                page([lead(2)], nextUrl), page([lead(1)]),
            );

            expect(urls).toHaveLength(4);
            expect(urls[2]!.searchParams.get("fields")).toBe(basic);
            expect(metadata().map((m) => m.facebookLeadId)).toEqual(["fb-lead-2", "fb-lead-1"]);
            expect(cursorUpdate()).toMatchObject({ lastCreatedTime: new Date("2026-09-01T02:00:00+0000") });
        });

        it.each([190, 102, 1, 2, 4, 17, 341, 368, 613, 80004])("does not retry with fewer fields for code %i, and leaves the cursor alone", async (code) => {
            const { results, urls } = await run(`s-error-${code}`, page([lead(2)], nextUrl), graphError(code));

            expect(urls).toHaveLength(2);
            expect(mockPrisma.lead.create).not.toHaveBeenCalled();
            expect(results[0]).toMatchObject({ synced: 0, error: `graph error ${code}` });
            expect(cursorUpdate()).toMatchObject({ status: "ERROR", lastError: `graph error ${code}` });
            expect(cursorUpdate()).not.toHaveProperty("lastCreatedTime");
        });

        it("does not retry with fewer fields after a timeout", async () => {
            const timeout = new DOMException("The operation timed out.", "TimeoutError");
            const { urls } = await run("s-timeout", { ok: true, json: () => Promise.reject(timeout) } as unknown as Response);

            expect(urls).toHaveLength(1);
            expect(cursorUpdate()).toMatchObject({ status: "ERROR" });
        });

        it("leaves the cursor alone when the request with today's fields fails too", async () => {
            const { results, urls } = await run("s-both", graphError(200), page([lead(2)], nextUrl), graphError(200));

            expect(urls).toHaveLength(3);
            expect(mockPrisma.lead.create).not.toHaveBeenCalled();
            expect(results[0]).toMatchObject({ synced: 0, error: "graph error 200" });
            expect(cursorUpdate()).not.toHaveProperty("lastCreatedTime");
            expect(mockLogger.warn).not.toHaveBeenCalled();
        });

        it("logs the fallback once for a page, not on every poll, and without token, URL or lead details", async () => {
            await run("s-once", graphError(100), page([lead(1)]));
            await run("s-once", graphError(100), page([lead(2)]));

            expect(mockLogger.warn).toHaveBeenCalledTimes(1);
            expect(JSON.stringify(mockLogger.warn.mock.calls)).not.toMatch(/page-access-token|https:|@example\.com|graph error/);
        });
    });

    it("follows Graph API pagination (paging.next) instead of only reading the first page of leads", async () => {
        mockPrisma.facebookLeadSource.findMany.mockResolvedValue([
            { id: "source-1", teamId: "team-1", pageId: "page-1", encryptedPageAccessToken: {}, lastError: null },
        ]);
        mockPrisma.facebookLeadSyncCursor.upsert.mockResolvedValue({ id: "cursor-1", lastCreatedTime: null });
        mockPrisma.facebookLeadSyncCursor.updateMany.mockResolvedValue({ count: 1 });
        mockPrisma.lead.findFirst.mockResolvedValue(null);
        mockPrisma.lead.create.mockResolvedValue({ id: "lead-1" });

        const nextPageUrl = "https://graph.facebook.com/v26.0/form-1/leads?after=cursor123&access_token=page-access-token";
        const fetchMock = vi.fn()
            .mockResolvedValueOnce(jsonResponse({ data: [{ id: "form-1" }] })) // leadgen_forms
            .mockResolvedValueOnce(
                jsonResponse({
                    data: [{ id: "fb-lead-1", created_time: "2026-09-01T00:00:00+0000", field_data: [{ name: "email", values: ["a@example.com"] }] }],
                    paging: { next: nextPageUrl },
                })
            ) // leads page 1
            .mockResolvedValueOnce(
                jsonResponse({
                    data: [{ id: "fb-lead-2", created_time: "2026-09-01T01:00:00+0000", field_data: [{ name: "email", values: ["b@example.com"] }] }],
                })
            ); // leads page 2 (no further paging.next)
        global.fetch = fetchMock as any;

        const results = await syncDueFacebookLeadSources();

        expect(fetchMock).toHaveBeenCalledTimes(3);
        expect(fetchMock).toHaveBeenNthCalledWith(3, nextPageUrl, expect.objectContaining({ signal: expect.any(AbortSignal) }));
        // Lead Ads calls a supported Graph API version (OPEN-300: v21.0 is retired on 2027-01-21).
        expect(fetchMock.mock.calls[0]![0]).toMatch(/^https:\/\/graph\.facebook\.com\/v26\.0\/page-1\/leadgen_forms\?/);
        expect(mockPrisma.lead.create).toHaveBeenCalledTimes(2);
        expect(results[0]).toMatchObject({ synced: 2 });
    });

    it("follows Graph API pagination for the leadgen_forms list too, not just leads", async () => {
        mockPrisma.facebookLeadSource.findMany.mockResolvedValue([
            { id: "source-1", teamId: "team-1", pageId: "page-1", encryptedPageAccessToken: {}, lastError: null },
        ]);
        mockPrisma.facebookLeadSyncCursor.upsert
            .mockResolvedValueOnce({ id: "cursor-1", lastCreatedTime: null })
            .mockResolvedValueOnce({ id: "cursor-2", lastCreatedTime: null });
        mockPrisma.facebookLeadSyncCursor.updateMany.mockResolvedValue({ count: 1 });
        mockPrisma.lead.findFirst.mockResolvedValue(null);
        mockPrisma.lead.create.mockResolvedValue({ id: "lead-1" });

        const nextFormsPageUrl = "https://graph.facebook.com/v26.0/page-1/leadgen_forms?after=cursor456&access_token=page-access-token";
        const fetchMock = vi.fn()
            .mockResolvedValueOnce(jsonResponse({ data: [{ id: "form-1" }], paging: { next: nextFormsPageUrl } })) // leadgen_forms page 1
            .mockResolvedValueOnce(jsonResponse({ data: [{ id: "form-2" }] })) // leadgen_forms page 2
            .mockResolvedValueOnce(jsonResponse({ data: [] })) // form-1's leads
            .mockResolvedValueOnce(jsonResponse({ data: [] })); // form-2's leads
        global.fetch = fetchMock as any;

        const results = await syncDueFacebookLeadSources();

        expect(fetchMock).toHaveBeenNthCalledWith(2, nextFormsPageUrl, expect.objectContaining({ signal: expect.any(AbortSignal) }));
        expect(results.map((r: any) => r.formId)).toEqual(["form-1", "form-2"]);
    });

    it("continues processing remaining leads (without duplicating already-recorded activity on the next poll) after one lead throws mid-batch", async () => {
        mockPrisma.facebookLeadSource.findMany.mockResolvedValue([
            { id: "source-1", teamId: "team-1", pageId: "page-1", encryptedPageAccessToken: {}, lastError: null },
        ]);
        mockPrisma.facebookLeadSyncCursor.upsert.mockResolvedValue({ id: "cursor-1", lastCreatedTime: null });
        mockPrisma.facebookLeadSyncCursor.updateMany.mockResolvedValue({ count: 1 });
        mockPrisma.lead.findFirst.mockResolvedValue(null);
        mockPrisma.lead.create
            .mockResolvedValueOnce({ id: "lead-1" })
            .mockRejectedValueOnce(new Error("db unavailable"))
            .mockResolvedValueOnce({ id: "lead-3" });

        const fetchMock = vi.fn()
            .mockResolvedValueOnce(jsonResponse({ data: [{ id: "form-1" }] })) // leadgen_forms
            .mockResolvedValueOnce(
                jsonResponse({
                    data: [
                        { id: "fb-lead-1", created_time: "2026-09-01T00:00:00+0000", field_data: [{ name: "email", values: ["a@example.com"] }] },
                        { id: "fb-lead-2", created_time: "2026-09-01T01:00:00+0000", field_data: [{ name: "email", values: ["b@example.com"] }] },
                        { id: "fb-lead-3", created_time: "2026-09-01T02:00:00+0000", field_data: [{ name: "email", values: ["c@example.com"] }] },
                    ],
                })
            );
        global.fetch = fetchMock as any;

        const results = await syncDueFacebookLeadSources();

        expect(mockPrisma.lead.create).toHaveBeenCalledTimes(3);
        expect(mockPrisma.leadActivity.create).toHaveBeenCalledTimes(2);
        expect(mockPrisma.facebookLeadSyncCursor.update).toHaveBeenCalledWith(
            expect.objectContaining({ data: expect.objectContaining({ status: "IDLE", lastCreatedTime: new Date("2026-09-01T02:00:00+0000") }) })
        );
        expect(results[0]).toMatchObject({ synced: 3 });
    });

    it("throws instead of silently truncating when Graph API pagination exceeds the safety cap", async () => {
        mockPrisma.facebookLeadSource.findMany.mockResolvedValue([
            { id: "source-1", teamId: "team-1", pageId: "page-1", encryptedPageAccessToken: {}, lastError: null },
        ]);
        mockPrisma.facebookLeadSyncCursor.upsert.mockResolvedValue({ id: "cursor-1", lastCreatedTime: null });
        mockPrisma.facebookLeadSyncCursor.updateMany.mockResolvedValue({ count: 1 });
        mockPrisma.facebookLeadSyncCursor.update.mockResolvedValue({});

        const loopingUrl = "https://graph.facebook.com/v26.0/form-1/leads?after=forever";
        const fetchMock = vi.fn()
            .mockResolvedValueOnce(jsonResponse({ data: [{ id: "form-1" }] })) // leadgen_forms
            .mockResolvedValue(
                jsonResponse({
                    data: [{ id: "fb-lead", created_time: "2026-09-01T00:00:00+0000", field_data: [] }],
                    paging: { next: loopingUrl },
                })
            ); // leads: always another page - never terminates on its own
        global.fetch = fetchMock as any;

        const results = await syncDueFacebookLeadSources();

        expect(results[0]).toMatchObject({ formId: "form-1", synced: 0 });
        expect(results[0].error).toMatch(/pagination exceeded/i);
        expect(mockPrisma.facebookLeadSyncCursor.update).toHaveBeenCalledWith(
            expect.objectContaining({ data: expect.objectContaining({ status: "ERROR" }) })
        );
    });

    it("updates an existing Lead (matched by email) instead of creating a duplicate", async () => {
        mockPrisma.facebookLeadSource.findMany.mockResolvedValue([
            { id: "source-1", teamId: "team-1", pageId: "page-1", encryptedPageAccessToken: {}, lastError: null },
        ]);
        mockPrisma.facebookLeadSyncCursor.upsert.mockResolvedValue({ id: "cursor-1", lastCreatedTime: null });
        mockPrisma.facebookLeadSyncCursor.updateMany.mockResolvedValue({ count: 1 });
        mockPrisma.lead.findFirst.mockResolvedValue({ id: "existing-lead", fullName: null, company: null, jobTitle: null, phone: null, source: "FACEBOOK_LEADS" });
        mockPrisma.lead.updateMany.mockResolvedValue({ count: 1 });
        mockPrisma.lead.findUniqueOrThrow.mockResolvedValue({ id: "existing-lead" });

        const fetchMock = vi.fn()
            .mockResolvedValueOnce(jsonResponse({ data: [{ id: "form-1" }] }))
            .mockResolvedValueOnce(
                jsonResponse({
                    data: [{ id: "fb-lead-2", created_time: "2026-09-01T00:00:00+0000", field_data: [{ name: "email", values: ["lead@example.com"] }] }],
                })
            );
        global.fetch = fetchMock as any;

        await syncDueFacebookLeadSources();

        expect(mockPrisma.lead.create).not.toHaveBeenCalled();
        expect(mockPrisma.lead.updateMany).toHaveBeenCalledWith(
            expect.objectContaining({ where: { id: "existing-lead", teamId: "team-1" } })
        );
    });

    it("does not silently succeed if the lead was reassigned out of the team between the lookup and the write", async () => {
        mockPrisma.facebookLeadSource.findMany.mockResolvedValue([
            { id: "source-1", teamId: "team-1", pageId: "page-1", encryptedPageAccessToken: {}, lastError: null },
        ]);
        mockPrisma.facebookLeadSyncCursor.upsert.mockResolvedValue({ id: "cursor-1", lastCreatedTime: null });
        mockPrisma.facebookLeadSyncCursor.updateMany.mockResolvedValue({ count: 1 });
        mockPrisma.lead.findFirst.mockResolvedValue({ id: "existing-lead", fullName: null, company: null, jobTitle: null, phone: null, source: "FACEBOOK_LEADS" });
        mockPrisma.lead.updateMany.mockResolvedValue({ count: 0 });

        const fetchMock = vi.fn()
            .mockResolvedValueOnce(jsonResponse({ data: [{ id: "form-1" }] }))
            .mockResolvedValueOnce(
                jsonResponse({
                    data: [{ id: "fb-lead-2", created_time: "2026-09-01T00:00:00+0000", field_data: [{ name: "email", values: ["lead@example.com"] }] }],
                })
            );
        global.fetch = fetchMock as any;

        await syncDueFacebookLeadSources();

        expect(mockPrisma.lead.findUniqueOrThrow).not.toHaveBeenCalled();
        expect(mockPrisma.leadActivity.create).not.toHaveBeenCalled();
    });

    it("skips a form whose sync cursor is already locked by another run", async () => {
        mockPrisma.facebookLeadSource.findMany.mockResolvedValue([
            { id: "source-1", teamId: "team-1", pageId: "page-1", encryptedPageAccessToken: {}, lastError: null },
        ]);
        mockPrisma.facebookLeadSyncCursor.upsert.mockResolvedValue({ id: "cursor-1", lastCreatedTime: null });
        mockPrisma.facebookLeadSyncCursor.updateMany.mockResolvedValue({ count: 0 }); // lost the claim

        const fetchMock = vi.fn().mockResolvedValueOnce(jsonResponse({ data: [{ id: "form-1" }] }));
        global.fetch = fetchMock as any;

        const results = await syncDueFacebookLeadSources();

        expect(results[0]).toMatchObject({ skipped: "locked" });
        // Only the leadgen_forms call happened - never fetched /leads for a locked form.
        expect(fetchMock).toHaveBeenCalledTimes(1);
    });
});
