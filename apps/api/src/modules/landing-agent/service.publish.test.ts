import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Prisma } from "@prisma/client";

// publishCampaign runs the Cloudflare edge push AFTER the DB transaction commits.
// These tests pin the fix for F-16: the returned object must surface the edge-push
// outcome (skipped / error) so the UI can't report an unqualified success when the
// page never actually reached Cloudflare.

const { mockPrisma, mockTx, publishPageToCloudflare } = vi.hoisted(() => {
    const tx = {
        landingPage: {
            updateMany: vi.fn().mockResolvedValue({ count: 1 }),
            findUniqueOrThrow: vi.fn().mockResolvedValue({ id: "page-1", slug: "my-campaign" }),
        },
        landingCampaign: {
            updateMany: vi.fn().mockResolvedValue({ count: 1 }),
            findUniqueOrThrow: vi.fn().mockResolvedValue({ id: "camp-1" }),
        },
    };
    return {
        mockTx: tx,
        publishPageToCloudflare: vi.fn(),
        mockPrisma: {
            landingCampaign: {
                findFirst: vi.fn().mockResolvedValue({
                    id: "camp-1",
                    name: "My Campaign",
                    pages: [{ id: "page-1", slug: "my-campaign" }],
                }),
            },
            landingPage: { findUnique: vi.fn() },
            customDomain: { findFirst: vi.fn() },
            $transaction: vi.fn(async (cb: (t: typeof tx) => unknown) => cb(tx)),
        },
    };
});

const banned = vi.hoisted(() => ({ load: vi.fn(async () => [] as string[]) }));
vi.mock("@/lib/ai/teamVoice", () => ({ loadBannedPhrases: banned.load }));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/aiService", () => ({ aiService: {} }));
vi.mock("@/modules/learning/EventStore", () => ({ EventStore: {}, SystemEventType: {} }));
vi.mock("@/lib/governance/audit", () => ({ audit: vi.fn() }));
vi.mock("@/lib/governance/guard", () => ({ enforcePolicy: vi.fn() }));
vi.mock("@/lib/outboxService", () => ({ OutboxService: { publishEvent: vi.fn() } }));
vi.mock("@/lib/blindIndexService", () => ({ BlindIndexService: {} }));
vi.mock("@/modules/governance/ApprovalService", () => ({ ApprovalService: {} }));
vi.mock("./service/cloudflarePagesService", () => ({
    cloudflarePagesService: { publishPageToCloudflare },
}));

import { landingAgentService } from "./service";

describe("landingAgentService.publishCampaign - edge-push outcome", () => {
    beforeEach(() => {
        vi.clearAllMocks();
    });

    it("surfaces a skipped edge push instead of reporting unqualified success", async () => {
        publishPageToCloudflare.mockResolvedValue({ status: "skipped", details: "not configured" });

        const result = await landingAgentService.publishCampaign({
            teamId: "team-1",
            userId: "user-1",
            campaignId: "camp-1",
            requireApproval: false,
        });

        expect(result.status).toBe("PUBLISHED");
        expect(result.cloudflare).toEqual({ status: "skipped" });
        // No Cloudflare copy means a connected domain can't serve the page.
        expect(result.liveDomain).toBeNull();
        expect(mockPrisma.customDomain.findFirst).not.toHaveBeenCalled();
    });

    it("surfaces an errored edge push (status only, no raw details leaked to the caller)", async () => {
        publishPageToCloudflare.mockResolvedValue({ status: "error", details: "Cloudflare KV write failed: 403 forbidden" });

        const result = await landingAgentService.publishCampaign({
            teamId: "team-1",
            userId: "user-1",
            campaignId: "camp-1",
            requireApproval: false,
        });

        expect(result.cloudflare).toEqual({ status: "error" });
        expect(JSON.stringify(result.cloudflare)).not.toContain("forbidden");
    });

    it("reports a pushed edge push on the happy path", async () => {
        publishPageToCloudflare.mockResolvedValue({ status: "pushed" });

        const result = await landingAgentService.publishCampaign({
            teamId: "team-1",
            userId: "user-1",
            campaignId: "camp-1",
            requireApproval: false,
        });

        expect(result.cloudflare).toEqual({ status: "pushed" });
    });

    it("returns the team's active connected domain once the page is on Cloudflare", async () => {
        publishPageToCloudflare.mockResolvedValue({ status: "pushed" });
        mockPrisma.customDomain.findFirst.mockResolvedValue({ domain: "go.example.com" });

        const result = await landingAgentService.publishCampaign({
            teamId: "team-1",
            userId: "user-1",
            campaignId: "camp-1",
            requireApproval: false,
        });

        expect(result.liveDomain).toBe("go.example.com");
        expect(mockPrisma.customDomain.findFirst).toHaveBeenCalledWith(
            expect.objectContaining({ where: { teamId: "team-1", status: "active" } })
        );
    });
});

describe("landingAgentService.publishCampaign - words the team never uses", () => {
    const publish = (page: Record<string, unknown>, requireApproval = false) => {
        mockPrisma.landingCampaign.findFirst.mockResolvedValueOnce({ id: "camp-1", name: "My Campaign", pages: [{ id: "page-1", slug: "my-campaign", ...page }] });
        return landingAgentService.publishCampaign({ teamId: "team-1", userId: "user-1", campaignId: "camp-1", requireApproval });
    };

    beforeEach(() => {
        vi.clearAllMocks();
        publishPageToCloudflare.mockResolvedValue({ status: "pushed" });
        banned.load.mockResolvedValue(["cheap"]);
    });
    afterEach(() => { banned.load.mockResolvedValue([]); });

    it.each([
        ["the text", { renderedJson: { html: "<section><h1>Cheap leads</h1></section>" } }],
        ["the unpublished changes", { renderedJson: { html: "<p>Good</p>" }, draftRenderedJson: { html: "<p>Cheap</p>" } }],
        ["the title", { title: "Cheap leads", renderedJson: { html: "<p>Good</p>" } }],
    ])("does not publish, or ask for approval, when %s has one", async (_, page) => {
        for (const requireApproval of [false, true]) {
            await expect(publish(page, requireApproval)).rejects.toMatchObject({ statusCode: 400, code: "BANNED_WORDS", message: expect.stringContaining('"cheap"') });
        }
        expect(mockPrisma.$transaction).not.toHaveBeenCalled();
        expect(publishPageToCloudflare).not.toHaveBeenCalled();
    });

    it("does not publish a version saved after the check, with or without unpublished changes", async () => {
        const updatedAt = new Date("2026-12-27T10:00:00.000Z");
        for (const draftRenderedJson of [null, { html: "<p>Cheap</p>" }]) {
            mockTx.landingPage.findUniqueOrThrow.mockResolvedValueOnce({ id: "page-1", slug: "my-campaign", renderedJson: { html: "<p>Cheap</p>" }, draftRenderedJson, updatedAt: new Date(updatedAt.getTime() + 1000) });
            mockTx.landingPage.updateMany.mockImplementationOnce(async ({ where }: any) => ({ count: where.updatedAt?.getTime() === updatedAt.getTime() ? 0 : 1 }));
            await expect(publish({ renderedJson: { html: "<p>Good</p>" }, updatedAt })).rejects.toMatchObject({ statusCode: 409, code: "CONFLICT" });
        }
        expect(publishPageToCloudflare).not.toHaveBeenCalled();
    });

    it("publishes once the changes take the word out, and does not read styles or links as text", async () => {
        const result = await publish({ renderedJson: { html: "<p>Cheap</p>" }, draftRenderedJson: { html: '<p class="cheap"><a href="https://example.com/cheap">Fair price</a></p>', css: ".cheap{color:red}" } });
        expect(result.status).toBe("PUBLISHED");
    });
});

describe("landingAgentService.publishCampaign - live draft (Phase 2)", () => {
    const LIVE = { html: "<section>live</section>", css: "" };
    const DRAFT = { html: "<section>draft</section>", css: "" };

    beforeEach(() => {
        vi.clearAllMocks();
        publishPageToCloudflare.mockResolvedValue({ status: "pushed" });
    });

    function givenCurrentPage(current: Record<string, unknown>) {
        mockPrisma.landingCampaign.findFirst.mockResolvedValueOnce({
            id: "camp-1",
            name: "My Campaign",
            pages: [{ id: "page-1", slug: "my-campaign", updatedAt: current["updatedAt"] }],
        });
        // The first read inside the transaction is the page as it stands right before the copy.
        mockTx.landingPage.findUniqueOrThrow.mockResolvedValueOnce({ id: "page-1", slug: "my-campaign", ...current });
    }

    it("copies the draft to the live columns, bumps version, clears the draft and pushes to KV", async () => {
        givenCurrentPage({
            version: 3,
            renderedJson: LIVE,
            editorState: { components: "live" },
            draftRenderedJson: DRAFT,
            draftEditorState: { components: "draft" },
        });

        await landingAgentService.publishCampaign({ teamId: "team-1", userId: "user-1", campaignId: "camp-1", requireApproval: false });

        expect(mockTx.landingPage.updateMany).toHaveBeenCalledWith({
            where: { id: "page-1", teamId: "team-1" },
            data: expect.objectContaining({
                status: "published",
                renderedJson: DRAFT,
                editorState: { components: "draft" },
                version: { increment: 1 },
                draftRenderedJson: Prisma.DbNull,
                draftEditorState: Prisma.DbNull,
            }),
        });
        expect(publishPageToCloudflare).toHaveBeenCalledWith("page-1");
    });

    it("keeps the live editor state when the draft has none, and still clears the draft columns", async () => {
        givenCurrentPage({ version: 3, renderedJson: LIVE, editorState: { components: "live" }, draftRenderedJson: DRAFT, draftEditorState: null });

        await landingAgentService.publishCampaign({ teamId: "team-1", userId: "user-1", campaignId: "camp-1", requireApproval: false });

        const data = mockTx.landingPage.updateMany.mock.calls[0][0].data;
        expect(data).toMatchObject({ renderedJson: DRAFT, draftRenderedJson: Prisma.DbNull, draftEditorState: Prisma.DbNull });
        expect(data).not.toHaveProperty("editorState");
    });

    it("only publishes the version that was checked", async () => {
        const updatedAt = new Date("2026-10-30T10:00:00.000Z");
        givenCurrentPage({ version: 3, renderedJson: LIVE, editorState: null, draftRenderedJson: DRAFT, draftEditorState: null, updatedAt });

        await landingAgentService.publishCampaign({ teamId: "team-1", userId: "user-1", campaignId: "camp-1", requireApproval: false });

        expect(mockTx.landingPage.updateMany.mock.calls[0][0].where).toEqual({ id: "page-1", teamId: "team-1", updatedAt });
    });

    it("refuses with a 409 when the draft changed during the publish, and does not push to KV", async () => {
        const updatedAt = new Date("2026-10-30T10:00:00.000Z");
        givenCurrentPage({ version: 3, renderedJson: LIVE, editorState: null, draftRenderedJson: DRAFT, draftEditorState: null, updatedAt });
        mockTx.landingPage.updateMany.mockResolvedValueOnce({ count: 0 });

        await expect(
            landingAgentService.publishCampaign({ teamId: "team-1", userId: "user-1", campaignId: "camp-1", requireApproval: false })
        ).rejects.toMatchObject({
            statusCode: 409,
            code: "CONFLICT",
            message: "The page was edited while publishing. Check your changes and publish again.",
        });
        expect(publishPageToCloudflare).not.toHaveBeenCalled();
    });

    it("a page with no draft publishes exactly as before: no copy, no version bump", async () => {
        givenCurrentPage({ version: 3, renderedJson: LIVE, editorState: null, draftRenderedJson: null, draftEditorState: null });

        await landingAgentService.publishCampaign({ teamId: "team-1", userId: "user-1", campaignId: "camp-1", requireApproval: false });

        const data = mockTx.landingPage.updateMany.mock.calls[0][0].data;
        expect(data).toEqual(expect.objectContaining({ status: "published" }));
        expect(data).not.toHaveProperty("renderedJson");
        expect(data).not.toHaveProperty("version");
        expect(data).not.toHaveProperty("draftRenderedJson");
        expect(mockTx.landingPage.updateMany.mock.calls[0][0].where).toEqual({ id: "page-1", teamId: "team-1" });
        expect(publishPageToCloudflare).toHaveBeenCalledWith("page-1");
    });

    it("returns the page's own active domain too, so the editor can open it there", async () => {
        publishPageToCloudflare.mockResolvedValue({ status: "pushed" });
        givenCurrentPage({ version: 1, renderedJson: LIVE, draftRenderedJson: null });
        // The second read is the page as published.
        mockTx.landingPage.findUniqueOrThrow.mockResolvedValueOnce({ id: "page-1", slug: "my-campaign", customDomainId: "cd-2" });
        mockPrisma.customDomain.findFirst.mockImplementation(async ({ where }: { where: { id?: string } }) =>
            where.id === "cd-2" ? { domain: "offers.example.com" } : { domain: "go.example.com" },
        );

        const result = await landingAgentService.publishCampaign({ teamId: "team-1", userId: "user-1", campaignId: "camp-1", requireApproval: false });

        expect(result.pageDomain).toBe("offers.example.com");
        expect(result.liveDomain).toBe("go.example.com");
        expect(mockPrisma.customDomain.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { id: "cd-2", teamId: "team-1", status: "active" } }));
    });

    it("returns no page domain when the page has none or the push did not land", async () => {
        publishPageToCloudflare.mockResolvedValue({ status: "skipped" });
        givenCurrentPage({ version: 1, renderedJson: LIVE, draftRenderedJson: null });
        // The second read is the page as published.
        mockTx.landingPage.findUniqueOrThrow.mockResolvedValueOnce({ id: "page-1", slug: "my-campaign", customDomainId: "cd-2" });

        const result = await landingAgentService.publishCampaign({ teamId: "team-1", userId: "user-1", campaignId: "camp-1", requireApproval: false });

        expect(result.pageDomain).toBeNull();
    });
});
