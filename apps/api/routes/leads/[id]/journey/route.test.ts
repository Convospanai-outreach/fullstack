import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockAuthorizeRole, mockGetCurrentContext, mockPrisma } = vi.hoisted(() => ({
    mockAuthorizeRole: vi.fn(),
    mockGetCurrentContext: vi.fn(),
    mockPrisma: {
        lead: {
            findFirst: vi.fn(),
            update: vi.fn(),
            updateMany: vi.fn(),
        },
        leadChannelStatus: {
            upsert: vi.fn(),
        },
        leadActivity: {
            create: vi.fn(),
        },
    },
}));

vi.mock("@/lib/auth", () => ({
    getCurrentContext: mockGetCurrentContext,
}));

vi.mock("@/lib/permissions", () => ({
    TeamRole: { MEMBER: "MEMBER" },
    authorizeRole: mockAuthorizeRole,
}));

vi.mock("@/lib/db", () => ({
    prisma: mockPrisma,
}));

function request(body: unknown) {
    return new Request("http://localhost/api/leads/lead-1/journey", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(body),
    });
}

function params(id = "lead-1") {
    return { params: Promise.resolve({ id }) };
}

/** What was saved on the lead: with a stage change (update) or without one (updateMany). */
const written = () => (mockPrisma.lead.update.mock.calls[0] ?? mockPrisma.lead.updateMany.mock.calls[0])?.[0].data;

describe("lead journey route", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGetCurrentContext.mockResolvedValue({ teamId: "team-1", userId: "user-1" });
        mockAuthorizeRole.mockResolvedValue(undefined);
        mockPrisma.lead.findFirst
            .mockResolvedValueOnce({
                id: "lead-1",
                teamId: "team-1",
                status: "CONTACTED",
                pipelineState: "WARM",
                hotAt: null,
                wonAt: null,
                lostAt: null,
                channelStatuses: [{ channel: "EMAIL", status: "CONTACTED" }],
            })
            .mockResolvedValueOnce({
                id: "lead-1",
                status: "MULTI_CHANNEL_CONTACTED",
                pipelineState: "WARM",
                channelStatuses: [
                    { channel: "EMAIL", status: "CONTACTED" },
                    { channel: "LINKEDIN", status: "CONTACTED" },
                ],
                leadActivities: [],
            });
        mockPrisma.lead.updateMany.mockResolvedValue({ count: 1 });
        mockPrisma.leadChannelStatus.upsert.mockResolvedValue({ id: "status-1" });
        mockPrisma.leadActivity.create.mockResolvedValue({ id: "activity-1" });
    });

    it("updates a channel, appends activity, and advances to multi-channel contacted", async () => {
        const { POST } = await import("./route");

        const response = await POST(request({
            channel: "LINKEDIN",
            status: "CONTACTED",
            notes: "Manual LinkedIn message sent.",
        }), params());
        const payload = await response.json();

        expect(response.status).toBe(200);
        expect(payload).toMatchObject({
            success: true,
            status: "MULTI_CHANNEL_CONTACTED",
            pipelineState: "WARM",
        });
        expect(mockPrisma.leadChannelStatus.upsert).toHaveBeenCalledWith({
            where: { leadId_channel: { leadId: "lead-1", channel: "LINKEDIN" } },
            update: { status: "CONTACTED", lastActivityAt: expect.any(Date) },
            create: { leadId: "lead-1", channel: "LINKEDIN", status: "CONTACTED", lastActivityAt: expect.any(Date) },
        });
        expect(mockPrisma.leadActivity.create).toHaveBeenCalledWith({
            data: expect.objectContaining({
                leadId: "lead-1",
                channel: "LINKEDIN",
                type: "LINKEDIN_CONTACTED",
                title: "LINKEDIN outreach marked done",
                notes: "Manual LinkedIn message sent.",
                createdBy: "user-1",
            }),
        });
        expect(mockPrisma.lead.updateMany).toHaveBeenCalledWith({
            where: { id: "lead-1", teamId: "team-1", status: "CONTACTED" },
            data: { status: "MULTI_CHANNEL_CONTACTED" },
        });
    });

    it("marks follow-up needed without downgrading pipeline progress", async () => {
        mockPrisma.lead.findFirst
            .mockReset()
            .mockResolvedValueOnce({
                id: "lead-1",
                teamId: "team-1",
                status: "REPLIED",
                pipelineState: "HOT",
                hotAt: new Date("2026-01-01T00:00:00Z"),
                channelStatuses: [{ channel: "EMAIL", status: "REPLIED" }],
            })
            .mockResolvedValueOnce({ id: "lead-1", status: "FOLLOW_UP_NEEDED", pipelineState: "HOT" });
        const { POST } = await import("./route");

        const response = await POST(request({ channel: "CALL", status: "FOLLOW_UP" }), params());

        expect(response.status).toBe(200);
        expect(mockPrisma.lead.updateMany).toHaveBeenCalledWith({
            where: { id: "lead-1", teamId: "team-1", status: "REPLIED" },
            data: { status: "FOLLOW_UP_NEEDED" },
        });
    });

    // The stage says what the lead did. A logged reply has not been read, and the rest is what we did.
    it.each([
        ["our own call", { channel: "CALL", status: "CONTACTED" }, "CONTACTED"],
        ["our own LinkedIn message", { channel: "LINKEDIN", status: "CONTACTED" }, "CONTACTED"],
        ["a follow-up reminder", { channel: "CALL", status: "FOLLOW_UP" }, "FOLLOW_UP_NEEDED"],
        ["a reply nobody has judged", { channel: "LINKEDIN", status: "REPLIED" }, "REPLIED"],
    ])("changes the status but not the stage for %s", async (_what, activity, status) => {
        mockPrisma.lead.findFirst
            .mockReset()
            .mockResolvedValueOnce({ id: "lead-1", teamId: "team-1", status: "NEW", pipelineState: "COLD", hotAt: null, channelStatuses: [] })
            .mockResolvedValueOnce({ id: "lead-1", status, pipelineState: "COLD" });
        const { POST } = await import("./route");

        const response = await POST(request(activity), params());

        expect(response.status).toBe(200);
        expect(mockPrisma.lead.updateMany).toHaveBeenCalledWith({
            where: { id: "lead-1", teamId: "team-1", status: "NEW" },
            data: { status },
        });
    });

    it.each([
        ["contacted", "CONTACTED", "MULTI_CHANNEL_CONTACTED"],
        ["drafted for", "DRAFTED", "MULTI_CHANNEL_ENGAGED"],
    ])("leaves a COLD lead COLD when it is %s on a second channel", async (_what, status, next) => {
        mockPrisma.lead.findFirst
            .mockReset()
            .mockResolvedValueOnce({ id: "lead-1", teamId: "team-1", status: "CONTACTED", pipelineState: "COLD", channelStatuses: [{ channel: "EMAIL", status: "CONTACTED" }] })
            .mockResolvedValueOnce({ id: "lead-1", status: next, pipelineState: "COLD" });
        const { POST } = await import("./route");

        await POST(request({ channel: "LINKEDIN", status }), params());

        expect(mockPrisma.lead.updateMany.mock.calls[0]![0].data).toEqual({ status: next });
    });

    it("supports explicit won/lost closure outcomes, and logs who closed the lead", async () => {
        const saved = {
            id: "lead-1",
            teamId: "team-1",
            status: "MEETING_SCHEDULED",
            pipelineState: "MEETING_CONFIRMED",
            wonAt: null,
            lostAt: null,
            channelStatuses: [{ channel: "CALL", status: "CONTACTED" }],
        };
        mockPrisma.lead.findFirst
            .mockReset()
            .mockResolvedValueOnce(saved)
            .mockResolvedValueOnce(saved)
            .mockResolvedValueOnce({ id: "lead-1", status: "WON", pipelineState: "CLOSED_WON" });
        const { POST } = await import("./route");

        const response = await POST(request({ channel: "CALL", status: "CLOSED", outcome: "WON" }), params());

        expect(response.status).toBe(200);
        expect(mockPrisma.lead.update).toHaveBeenCalledExactlyOnceWith({
            where: { id: "lead-1", teamId: "team-1", status: "MEETING_SCHEDULED", pipelineState: "MEETING_CONFIRMED" },
            data: {
                status: "WON",
                pipelineState: "CLOSED_WON",
                pipelineStateChangedAt: expect.any(Date),
                wonAt: expect.any(Date),
                lostReason: null,
                lostNote: null,
                leadActivities: { create: expect.objectContaining({
                    type: "STAGE_CHANGED",
                    title: "Meeting Confirmed to Won: closed by the team",
                    metadata: expect.objectContaining({ cause: "PERSON" }),
                    createdBy: "user-1",
                }) },
            },
        });
        expect(mockPrisma.lead.updateMany).not.toHaveBeenCalled();
    });

    // COMPLETED means the meeting was held. The deal can still be won or lost after it.
    describe("a lead whose meeting was held", () => {
        const record = async (body: object, lead: object = {}) => {
            mockPrisma.lead.findFirst
                .mockReset()
                .mockResolvedValue({ id: "lead-1", teamId: "team-1", status: "MEETING_SCHEDULED", pipelineState: "COMPLETED", hotAt: new Date(), channelStatuses: [], ...lead });
            const { POST } = await import("./route");
            expect((await POST(request({ channel: "CALL", ...body }), params())).status).toBe(200);
            return written();
        };

        it("can be won, with its deal value", async () => {
            expect(await record({ status: "CLOSED", outcome: "WON", dealValue: 900 })).toEqual({
                status: "WON", pipelineState: "CLOSED_WON", pipelineStateChangedAt: expect.any(Date), wonAt: expect.any(Date), value: 900, lostReason: null, lostNote: null, leadActivities: expect.anything(),
            });
        });

        it.each(["LOST", "NOT_RELEVANT"])("can be closed as %s", async (outcome) => {
            expect(await record({ status: "CLOSED", outcome })).toEqual({
                status: "LOST", pipelineState: "CLOSED_LOST", pipelineStateChangedAt: expect.any(Date), lostAt: expect.any(Date), lostReason: null, lostNote: null, leadActivities: expect.anything(),
            });
        });

        it.each([{ status: "CONTACTED" }, { status: "FOLLOW_UP" }, { status: "REPLIED" }, { status: "CLOSED" }])("is not changed by %o", async (activity) => {
            expect(await record(activity)).toBeUndefined();
        });

        it.each([
            ["won", { status: "WON", pipelineState: "CLOSED_WON", wonAt: new Date() }, "LOST"],
            ["lost", { status: "LOST", pipelineState: "CLOSED_LOST", lostAt: new Date() }, "WON"],
            ["won, with the stage left at COMPLETED", { status: "WON" }, "LOST"],
            ["won, in the older spelling", { status: "CLOSED_WON" }, "LOST"],
            ["lost, in the older spelling", { status: "CLOSED_LOST" }, "WON"],
        ])("stays %s once it is closed", async (_what, lead, outcome) => {
            expect(await record({ status: "CLOSED", outcome }, lead)).toBeUndefined();
        });
    });

    describe("deal value", () => {
        const save = async (body: object, lead: object = {}) => {
            mockPrisma.lead.findFirst
                .mockReset()
                .mockResolvedValue({ id: "lead-1", teamId: "team-1", status: "CONTACTED", pipelineState: "WARM", value: 700, channelStatuses: [], ...lead });
            const { POST } = await import("./route");
            return POST(request({ channel: "CALL", ...body }), params());
        };

        it("is saved with the win", async () => {
            expect((await save({ status: "CLOSED", outcome: "WON", dealValue: 12500.5 })).status).toBe(200);
            expect(written()).toMatchObject({ status: "WON", pipelineState: "CLOSED_WON", value: 12500.5 });
        });

        it("can be filled in on a deal already won, without moving its won date", async () => {
            await save({ status: "CLOSED", outcome: "WON", dealValue: 900 }, { status: "WON", pipelineState: "CLOSED_WON", wonAt: new Date("2026-11-01") });
            expect(written()).toEqual({ value: 900 });
        });

        it("can be filled in on an older win whose stage never moved to won", async () => {
            await save({ status: "CLOSED", outcome: "WON", dealValue: 900 }, { status: "WON", pipelineState: "HOT", hotAt: new Date() });
            expect(written()).toEqual({ value: 900 });
        });

        it("keeps the saved value when left out", async () => {
            await save({ status: "CLOSED", outcome: "WON" });
            expect(written()).not.toHaveProperty("value");
        });

        it.each([
            ["a lost outcome", { status: "CLOSED", outcome: "LOST" }, {}],
            ["an open activity", { status: "CONTACTED", outcome: "WON" }, {}],
            ["a lead already lost", { status: "CLOSED", outcome: "WON" }, { status: "LOST", pipelineState: "CLOSED_LOST", lostAt: new Date() }],
        ])("is ignored for %s", async (_what, body, lead) => {
            expect((await save({ ...body, dealValue: 900 }, lead)).status).toBe(200);
            expect(written() ?? {}).not.toHaveProperty("value");
        });

        it.each([-1, "900"])("rejects %s and saves nothing", async (dealValue) => {
            expect((await save({ status: "CLOSED", outcome: "WON", dealValue })).status).toBe(400);
            expect(mockPrisma.leadActivity.create).not.toHaveBeenCalled();
        });
    });

    describe("why a deal was lost", () => {
        const save = async (body: object, lead: object = {}) => {
            mockPrisma.lead.findFirst
                .mockReset()
                .mockResolvedValue({ id: "lead-1", teamId: "team-1", status: "REPLIED", pipelineState: "HOT", hotAt: new Date(), channelStatuses: [], ...lead });
            const { POST } = await import("./route");
            return POST(request({ channel: "CALL", status: "CLOSED", outcome: "LOST", ...body }), params());
        };
        const LOST = { status: "LOST", pipelineState: "CLOSED_LOST", lostAt: new Date("2026-11-01"), lostReason: "PRICE", lostNote: null };

        it.each(["LOST", "NOT_RELEVANT"])("is saved with the loss, for %s", async (outcome) => {
            expect((await save({ outcome, lostReason: "COMPETITOR" })).status).toBe(200);
            expect(written()).toMatchObject({ pipelineState: "CLOSED_LOST", lostReason: "COMPETITOR", lostNote: null });
        });

        it("is not needed to close a deal, as from an older page", async () => {
            expect((await save({})).status).toBe(200);
            expect(written()).toMatchObject({ status: "LOST", pipelineState: "CLOSED_LOST", lostReason: null, lostNote: null });
        });

        it("keeps a note only with Other", async () => {
            await save({ lostReason: "OTHER", lostNote: "  Merged with a rival " });
            expect(written()).toMatchObject({ lostReason: "OTHER", lostNote: "Merged with a rival" });
            mockPrisma.lead.update.mockClear();
            await save({ lostReason: "PRICE", lostNote: "left in the field" });
            expect(written()).toMatchObject({ lostReason: "PRICE", lostNote: null });
        });

        it.each([{ lostReason: "TOO_FAR" }, { lostReason: "" }, { lostReason: "OTHER", lostNote: "x".repeat(201) }])("refuses %o and saves nothing", async (body) => {
            expect((await save(body)).status).toBe(400);
            expect(mockPrisma.lead.update).not.toHaveBeenCalled();
            expect(mockPrisma.leadActivity.create).not.toHaveBeenCalled();
        });

        it("is saved for an opted-out lead, which keeps that status", async () => {
            await save({ lostReason: "BAD_TIMING" }, { status: "UNSUBSCRIBED" });
            expect(written()).toMatchObject({ pipelineState: "CLOSED_LOST", lostReason: "BAD_TIMING" });
            expect(written()).not.toHaveProperty("status");
        });

        it.each([
            ["won", { status: "CLOSED", outcome: "WON" }],
            ["contacted", { status: "CONTACTED", outcome: "LOST" }],
            ["closed with no outcome", { status: "CLOSED", outcome: undefined }],
        ])("is ignored for a lead that is %s", async (_what, body) => {
            expect((await save({ ...body, lostReason: "PRICE" })).status).toBe(200);
            expect(written()?.lostReason ?? null).toBeNull();
        });

        it.each([
            ["won", { status: "WON", pipelineState: "CLOSED_WON", wonAt: new Date() }],
            ["won, in the older spelling", { status: "CLOSED_WON" }],
            ["won, with a status that says lost", { status: "LOST", pipelineState: "CLOSED_WON", wonAt: new Date() }],
        ])("does not turn a deal that is %s into a lost one", async (_what, lead) => {
            await save({ lostReason: "PRICE" }, lead);
            expect(written()).toBeUndefined();
        });

        it.each([
            ["", LOST],
            [", only by its status", { status: "CLOSED_LOST" }],
            [", with no date, which it does not get from this", { ...LOST, lostAt: null }],
            [" and opted out", { ...LOST, status: "DNC" }],
        ])("can be put right on a lead that is already lost%s", async (_what, lead) => {
            expect((await save({ lostReason: "OTHER", lostNote: "Moved abroad" }, lead)).status).toBe(200);
            expect(mockPrisma.lead.update).not.toHaveBeenCalled();
            expect(mockPrisma.lead.updateMany).toHaveBeenCalledExactlyOnceWith({
                where: { id: "lead-1", teamId: "team-1", status: lead.status, pipelineState: "pipelineState" in lead ? lead.pipelineState : "HOT" },
                data: { lostReason: "OTHER", lostNote: "Moved abroad" },
            });
        });

        it.each([{ outcome: "WON" }, { outcome: undefined }, { status: "CONTACTED" }])("stays as saved on an already lost lead for %o", async (body) => {
            expect((await save({ ...body, lostReason: "OTHER" }, LOST)).status).toBe(200);
            expect(mockPrisma.lead.updateMany).not.toHaveBeenCalled();
            expect(written()).toBeUndefined();
        });

        it.each([
            ["lost", { ...LOST, lostAt: null }, {}],
            ["lost", { ...LOST, lostAt: null }, { status: "CONTACTED", outcome: undefined }],
            ["won", { status: "WON", pipelineState: "CLOSED_WON", wonAt: null }, { status: "CONTACTED", outcome: undefined }],
        ])("an old deal marked %s with no date does not get today's date from later activity", async (_what, lead, body) => {
            expect((await save(body, lead)).status).toBe(200);
            expect(written()).toBeUndefined();
        });

        it("stays as saved when none is given for a lead that is already lost", async () => {
            expect((await save({}, LOST)).status).toBe(200);
            expect(written()).toBeUndefined();
        });

        it("says so when an already lost lead changed meanwhile, and logs nothing", async () => {
            mockPrisma.lead.updateMany.mockResolvedValue({ count: 0 });
            const response = await save({ lostReason: "PRICE" }, LOST);
            expect(response.status).toBe(409);
            expect((await response.json()).error).toMatch(/reason was not saved/);
            expect(mockPrisma.leadActivity.create).not.toHaveBeenCalled();
            expect(mockPrisma.leadChannelStatus.upsert).not.toHaveBeenCalled();
        });
    });

    it.each([
        ["DNC", { status: "CONTACTED" }],
        ["DO_NOT_CONTACT", { status: "FOLLOW_UP" }],
        ["OPT_OUT", { status: "REPLIED" }],
        ["unsubscribed", { status: "CAPTURED" }],
        ["BOUNCED", { status: "CLOSED", outcome: "WON" }],
        ["STOPPED", { status: "CLOSED", outcome: "LOST" }],
    ])("keeps the %s status when recording %o", async (optedOut, activity) => {
        const lead = {
            id: "lead-1",
            teamId: "team-1",
            status: optedOut,
            pipelineState: "WARM",
            channelStatuses: [{ channel: "EMAIL", status: "CONTACTED" }],
        };
        mockPrisma.lead.findFirst.mockReset().mockResolvedValue(lead);
        const { POST } = await import("./route");

        const response = await POST(request({ channel: "LINKEDIN", ...activity }), params());

        expect(response.status).toBe(200);
        expect(mockPrisma.leadActivity.create).toHaveBeenCalled();
        const writes = [...mockPrisma.lead.updateMany.mock.calls, ...mockPrisma.lead.update.mock.calls];
        for (const [call] of writes) {
            expect(call.data).not.toHaveProperty("status");
        }
        // An outcome still closes the lead.
        expect(mockPrisma.lead.update).toHaveBeenCalledTimes("outcome" in activity ? 1 : 0);
    });

    it("says so when the lead changed meanwhile and could not be closed, and logs nothing", async () => {
        mockPrisma.lead.findFirst.mockReset().mockResolvedValue({ id: "lead-1", teamId: "team-1", status: "CONTACTED", pipelineState: "WARM", channelStatuses: [] });
        mockPrisma.lead.update.mockRejectedValueOnce({ code: "P2025" }).mockRejectedValueOnce({ code: "P2025" }).mockRejectedValueOnce({ code: "P2025" });
        const { POST } = await import("./route");

        const response = await POST(request({ channel: "CALL", status: "CLOSED", outcome: "WON", dealValue: 900 }), params());

        expect(response.status).toBe(409);
        expect(mockPrisma.leadActivity.create).not.toHaveBeenCalled();
        expect(mockPrisma.leadChannelStatus.upsert).not.toHaveBeenCalled();
    });

    it("does not overwrite an opt-out saved after the lead was read", async () => {
        const stored = { id: "lead-1", teamId: "team-1", status: "UNSUBSCRIBED", pipelineState: "WARM" };
        mockPrisma.lead.findFirst
            .mockReset()
            .mockResolvedValueOnce({ ...stored, status: "CONTACTED", channelStatuses: [] })
            .mockResolvedValue(stored);
        mockPrisma.lead.updateMany.mockImplementation(async ({ where, data }) => {
            if (where.status !== undefined && where.status !== stored.status) return { count: 0 };
            Object.assign(stored, data);
            return { count: 1 };
        });
        const { POST } = await import("./route");

        const response = await POST(request({ channel: "EMAIL", status: "REPLIED" }), params());

        expect(response.status).toBe(200);
        expect(stored.status).toBe("UNSUBSCRIBED");
    });

    it("rejects invalid journey updates", async () => {
        const { POST } = await import("./route");

        const response = await POST(request({ channel: "FAX", status: "CONTACTED" }), params());
        const payload = await response.json();

        expect(response.status).toBe(400);
        expect(payload.code).toBe("VALIDATION_ERROR");
        expect(mockPrisma.leadChannelStatus.upsert).not.toHaveBeenCalled();
    });
});
