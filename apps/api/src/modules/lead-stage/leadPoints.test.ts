import { describe, expect, it } from "vitest";
import { countPoints, decideStage, intentOf, type Evidence } from "./leadPoints";

const NOW = new Date("2026-12-22T12:00:00Z");
const daysAgo = (days: number) => new Date(NOW.getTime() - days * 86_400_000);
const click = (days: number, secondsAfterSend = 3600) => ({ at: daysAgo(days), secondsAfterSend });
const evidence = (over: Partial<Evidence> = {}): Evidence => ({ clicks: [], invitationAt: null, signalAt: null, form: false, moves: [], ...over });
const points = (over: Partial<Evidence>) => countPoints(evidence(over), NOW).points;
const move = (from: string, to: string, cause: string) => ({ from, to, cause });

describe("countPoints", () => {
    it("gives the points of the design's table", () => {
        expect(points({ clicks: [click(0)] })).toBe(15);
        expect(points({ clicks: [click(3), click(0)] })).toBe(30);
        expect(points({ clicks: [click(1), click(1), click(1), click(1)] })).toBe(30);
        expect(points({ clicks: [click(0)], signalAt: daysAgo(2) })).toBe(40);
        expect(points({ clicks: [click(0), click(0)], invitationAt: daysAgo(5), signalAt: daysAgo(2) })).toBe(70);
        expect(points({})).toBe(0);
    });

    it("halves points every 30 days", () => {
        const all = (days: number) => points({ clicks: [click(days), click(days)], invitationAt: daysAgo(days), signalAt: daysAgo(days) });
        expect(all(29)).toBe(70);
        expect(all(30)).toBe(35);
        expect(all(60)).toBe(18);
        // More clicks than count do not keep the full points any longer.
        const four = (days: number) => points({ clicks: [click(days), click(days), click(days), click(days)] });
        expect([four(29), four(30), four(60)]).toEqual([30, 15, 8]);
        expect(points({ clicks: [click(40), click(40), click(40), click(0)] })).toBe(23);
    });

    it("says what the points are for, and leaves out what gave none", () => {
        expect(countPoints(evidence({ clicks: [click(0), click(1)], invitationAt: daysAgo(40) }), NOW).parts).toEqual([
            { name: "Email clicks", points: 30, text: "clicked links in 2 emails" },
            { name: "LinkedIn", points: 8, text: "accepted your invitation" },
        ]);
    });
});

describe("intentOf", () => {
    it("keeps the old scale: Warm is 0.4 and Hot is 0.7", () => {
        expect([0, 15, 30, 45, 60, 70, 100].map((points) => Number(intentOf(points).toFixed(3)))).toEqual([0, 0.2, 0.4, 0.55, 0.7, 0.775, 1]);
    });
});

describe("decideStage", () => {
    const decide = (stage: string, over: Partial<Evidence>, status = "CONTACTED") => decideStage({ pipelineState: stage, status }, evidence(over), NOW);
    const forty = { clicks: [click(0)], signalAt: daysAgo(1) };
    const seventy = { clicks: [click(0), click(0)], invitationAt: daysAgo(5), signalAt: daysAgo(2) };

    it("30 points are Warm, 60 are Hot", () => {
        expect(decide("COLD", { clicks: [click(0)] }).target).toBe("COLD");
        expect(decide("COLD", { clicks: [click(0), click(0)] }).target).toBe("WARM");
        expect(decide("WARM", forty).target).toBe("WARM");
        expect(decide("COLD", seventy).target).toBe("HOT");
    });

    it("goes up one stage at a time, and says why", () => {
        expect(decide("COLD", seventy).step).toEqual({ to: "WARM", cause: "POINTS", why: "70 points: clicked links in 2 emails, accepted your invitation, strong buying signal about the company" });
        expect(decide("WARM", seventy).step).toMatchObject({ to: "HOT", cause: "POINTS" });
        expect(decide("HOT", seventy).step).toBeNull();
    });

    it("a filled in form is Warm without any points, and stays Warm", () => {
        expect(decide("COLD", { form: true })).toMatchObject({ target: "WARM", step: { to: "WARM", cause: "FORM", why: "filled in your form" } });
        expect(decide("WARM", { form: true, moves: [move("COLD", "WARM", "POINTS")] }).step).toBeNull();
        expect(decide("COLD", { form: true, ...seventy })).toMatchObject({ target: "HOT", step: { to: "WARM", cause: "FORM" } });
    });

    it("cools a stage that points set", () => {
        const up = [move("COLD", "WARM", "POINTS"), move("WARM", "HOT", "POINTS")];
        expect(decide("HOT", { moves: up, clicks: [click(40), click(40)], signalAt: daysAgo(5) })).toMatchObject({ target: "WARM", step: { to: "WARM", cause: "POINTS", why: "40 points, Hot needs 60" } });
        expect(decide("HOT", { moves: up }).step).toMatchObject({ to: "COLD", why: "0 points, Warm needs 30" });
        expect(decide("HOT", { moves: [move("COLD", "HOT", "SIGNAL")] }).target).toBe("COLD");
    });

    it("never cools below the stage a person, a form or a reply set", () => {
        expect(decide("HOT", { moves: [move("COLD", "WARM", "PERSON"), move("WARM", "HOT", "POINTS")] }).target).toBe("WARM");
        expect(decide("HOT", { moves: [move("COLD", "HOT", "REPLY")] }).step).toBeNull();
        expect(decide("HOT", { moves: [move("COLD", "WARM", "POINTS"), move("WARM", "HOT", "POINTS"), move("HOT", "HOT", "REPLY")] }).step).toBeNull();
        // Raised, cooled and raised again by points: still only as low as the person's Warm.
        expect(decide("HOT", { moves: [move("COLD", "WARM", "PERSON"), move("WARM", "HOT", "POINTS"), move("HOT", "WARM", "POINTS"), move("WARM", "HOT", "POINTS")] }).target).toBe("WARM");
    });

    it("leaves a stage nobody recorded a reason for, and says so", () => {
        expect(decide("HOT", {})).toMatchObject({ target: "HOT", step: null, unknownOrigin: true });
        expect(decide("HOT", { moves: [move("COLD", "WARM", "POINTS")] })).toMatchObject({ step: null, unknownOrigin: true });
        expect(decide("HOT", seventy).unknownOrigin).toBe(false);
        expect(decide("COLD", {}).unknownOrigin).toBe(false);
    });

    it("does not touch a lead with a meeting or a closed one, nor raise one that asked us to stop", () => {
        for (const stage of ["COORDINATING", "MEETING_CONFIRMED", "COMPLETED", "CLOSED_WON", "CLOSED_LOST"]) {
            expect(decide(stage, seventy)).toMatchObject({ target: stage, step: null, unknownOrigin: false });
        }
        expect(decide("COLD", { ...seventy, form: true }, "UNSUBSCRIBED")).toMatchObject({ target: "COLD", step: null });
        expect(decide("WARM", { moves: [move("COLD", "WARM", "POINTS")] }, "unsubscribed").target).toBe("COLD");
    });
});
