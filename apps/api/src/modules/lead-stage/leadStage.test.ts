import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/db", () => ({ prisma: { organizationPolicy: { findUnique: vi.fn() } } }));

import { LOST_REASONS, mayMove, stagePatch, type StageCause } from "../../../../../packages/db/leadStage";
import { moveLeadStage } from "./leadStage";

const STAGES = ["COLD", "WARM", "HOT", "COORDINATING", "MEETING_CONFIRMED", "COMPLETED", "CLOSED_WON", "CLOSED_LOST"];
const moves = (cause: StageCause) => STAGES.flatMap((from) => STAGES.filter((to) => mayMove(cause, from, to)).map((to) => `${from}>${to}`));

describe("who may move a lead where", () => {
    it.each<[StageCause, string[]]>([
        ["POINTS", ["COLD>WARM", "COLD>HOT", "WARM>COLD", "WARM>HOT", "HOT>COLD", "HOT>WARM"]],
        ["SIGNAL", ["COLD>HOT", "WARM>HOT"]],
        ["FORM", ["COLD>WARM"]],
        ["REPLY", ["COLD>HOT", "WARM>HOT"]],
        ["BOOKING", ["COLD>MEETING_CONFIRMED", "WARM>MEETING_CONFIRMED", "HOT>MEETING_CONFIRMED", "COORDINATING>MEETING_CONFIRMED"]],
    ])("%s", (cause, expected) => expect(moves(cause)).toEqual(expected));

    it("a caller never touches a closed lead or a held meeting, except to report it lost", () => {
        const caller = moves("CALLER");
        expect(caller.filter((move) => move.startsWith("CLOSED"))).toEqual([]);
        expect(caller.filter((move) => move.startsWith("COMPLETED"))).toEqual(["COMPLETED>CLOSED_LOST"]);
        expect(caller).not.toContain("MEETING_CONFIRMED>COORDINATING");
    });

    it("only a person marks a lead won, and won is final", () => {
        for (const cause of ["POINTS", "SIGNAL", "FORM", "REPLY", "BOOKING", "CALLER"] as const) {
            expect(moves(cause).filter((move) => move.endsWith(">CLOSED_WON"))).toEqual([]);
        }
        expect(moves("PERSON").filter((move) => move.startsWith("CLOSED_WON"))).toEqual([]);
        expect(mayMove("PERSON", "WARM", "CLOSED_WON")).toBe(true);
    });

    it("a person moves forward only, and may reopen a lost lead", () => {
        expect(mayMove("PERSON", "HOT", "WARM")).toBe(false);
        expect(mayMove("PERSON", "COLD", "COMPLETED")).toBe(true);
        expect(moves("PERSON").filter((move) => move.startsWith("CLOSED_LOST"))).toEqual(["CLOSED_LOST>HOT", "CLOSED_LOST>CLOSED_WON"]);
    });

    it("refuses a stage it does not know", () => {
        expect(mayMove("PERSON", "HOT", "INITIATED")).toBe(false);
        expect(mayMove("POINTS", "COLD", "INITIATED")).toBe(false);
    });
});

describe("what a move saves", () => {
    const now = new Date("2026-12-22T10:00:00Z");

    it("the stage, its date and the reason, in one write", () => {
        expect(stagePatch({ pipelineState: "WARM" }, "HOT", { cause: "REPLY", why: "Replied with interest" }, now)).toEqual({
            pipelineState: "HOT", pipelineStateChangedAt: now, hotAt: now,
            leadActivities: { create: {
                channel: "STAGE", type: "STAGE_CHANGED", title: "Warm to Hot: Replied with interest", createdBy: null,
                metadata: { from: "WARM", to: "HOT", cause: "REPLY", why: "Replied with interest" },
            } },
        });
    });

    it("keeps the first Hot date, and clears the lost date when a lead is reopened", () => {
        const first = new Date("2026-11-01T00:00:00Z");
        const patch = stagePatch({ pipelineState: "CLOSED_LOST", hotAt: first }, "HOT", { cause: "PERSON", why: "Reopened", userId: "u1" }, now);
        expect(patch).toMatchObject({ lostAt: null, leadActivities: { create: { createdBy: "u1" } } });
        expect(patch).not.toHaveProperty("hotAt");
    });

    it("why it was lost, and nothing left over from an earlier loss when no reason is given", () => {
        const close = (lost?: Parameters<typeof stagePatch>[2]["lost"]) => stagePatch({ pipelineState: "HOT" }, "CLOSED_LOST", { cause: "PERSON", why: "x", lost }, now);
        expect(close({ reason: "PRICE", note: "left over" })).toMatchObject({ lostAt: now, lostReason: "PRICE", lostNote: null });
        expect(close({ reason: "OTHER", note: "Merged with a rival" })).toMatchObject({ lostReason: "OTHER", lostNote: "Merged with a rival" });
        expect(close({ reason: "OTHER" })).toMatchObject({ lostReason: "OTHER", lostNote: null });
        expect(close()).toMatchObject({ lostAt: now, lostReason: null, lostNote: null });
    });

    it.each([
        ["CLOSED_LOST", "HOT"], // reopened
        ["CLOSED_LOST", "CLOSED_WON"],
        ["HOT", "CLOSED_WON"], // lost only by its status, as older rows are
    ])("no reason any more after %s to %s, also when one is sent", (from, to) => {
        const patch = stagePatch({ pipelineState: from }, to, { cause: "PERSON", why: "x", lost: { reason: "PRICE" } }, now);
        expect(patch).toMatchObject({ lostReason: null, lostNote: null });
    });

    it("the eight reasons the owner chose, in this order", () => {
        expect(LOST_REASONS.map(({ label }) => label)).toEqual([
            "Price", "No budget", "Bad timing", "Chose a competitor", "Already has a solution", "Not a fit", "No response", "Other",
        ]);
    });

    it("nothing when the rules do not allow it", () => {
        expect(stagePatch({ pipelineState: "CLOSED_WON" }, "HOT", { cause: "REPLY", why: "x" })).toBeNull();
        expect(stagePatch({ pipelineState: null }, "COLD", { cause: "POINTS", why: "x" })).toBeNull();
    });
});

describe("moving a lead while someone else does too", () => {
    /** Like Prisma: an update whose filter matches no row throws P2025. */
    function store(stage: string, onRead: (lead: { pipelineState: string }) => void = () => {}) {
        const lead = { pipelineState: stage, hotAt: null };
        const update = vi.fn(async ({ where, data }: any) => {
            if (where.pipelineState !== lead.pipelineState) throw Object.assign(new Error("not found"), { code: "P2025" });
            return Object.assign(lead, data);
        });
        const findFirst = vi.fn(async () => { const read = { ...lead }; onRead(lead); return read; });
        return { lead, update, db: { lead: { findFirst, update } } as any };
    }
    const hot = { leadId: "l1", teamId: "t1", to: "HOT", cause: "REPLY", why: "Replied" } as const;

    it("applies the rules again to the stage saved in between", async () => {
        const { db, lead } = store("COLD", (stored) => { stored.pipelineState = "CLOSED_WON"; });
        expect(await moveLeadStage(db, hot)).toEqual({ moved: false, from: "CLOSED_WON" });
        expect(lead.pipelineState).toBe("CLOSED_WON");
    });

    it("does not move a lead that left the stage the decision was made on", async () => {
        const { db, update } = store("WARM");
        expect(await moveLeadStage(db, { ...hot, from: "COLD" })).toEqual({ moved: false, from: "WARM" });
        expect(update).not.toHaveBeenCalled();
    });

    it("keeps to the team, and saves the caller's own columns with it", async () => {
        const { db, update } = store("COLD");
        expect(await moveLeadStage(db, { ...hot, where: { status: "NEW" }, data: { status: "REPLIED" } })).toEqual({ moved: true, from: "COLD" });
        expect(update.mock.calls[0]![0]).toMatchObject({ where: { id: "l1", teamId: "t1", status: "NEW", pipelineState: "COLD" }, data: { status: "REPLIED", pipelineState: "HOT" } });
    });

    it("saves why a lead was lost with the move, and drops it when the lead is reopened", async () => {
        const { db, lead } = store("HOT");
        await moveLeadStage(db, { ...hot, to: "CLOSED_LOST", cause: "PERSON", lost: { reason: "NO_BUDGET" } });
        expect(lead).toMatchObject({ pipelineState: "CLOSED_LOST", lostReason: "NO_BUDGET", lostNote: null });
        await moveLeadStage(db, { ...hot, cause: "PERSON" });
        expect(lead).toMatchObject({ pipelineState: "HOT", lostAt: null, lostReason: null, lostNote: null });
    });

    it("passes on any other database error", async () => {
        const { db, update } = store("COLD");
        update.mockRejectedValue(new Error("connection lost"));
        await expect(moveLeadStage(db, hot)).rejects.toThrow("connection lost");
    });
});
