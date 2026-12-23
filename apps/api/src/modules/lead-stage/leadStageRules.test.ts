import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { prisma, leadsToRate, scoreAndPersist } = vi.hoisted(() => ({
    prisma: { organizationPolicy: { findMany: vi.fn() } },
    leadsToRate: vi.fn(),
    scoreAndPersist: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma }));
vi.mock("./leadEvidence", () => ({
    leadsToRate,
    evidenceFor: vi.fn(async (ids: string[]) => new Map(ids.map((id) => [id, { clicks: [], invitationAt: null, signalAt: null, form: false, moves: [] }]))),
}));
vi.mock("@/modules/scoring/service/LeadScoringService", () => ({ leadScoringService: { scoreAndPersist } }));

/** Leads with points that nothing explains any more, so every one is due. */
const leads = (team: string, count: number) =>
    Array.from({ length: count }, (_, i) => ({ id: `${team}-${String(i).padStart(4, "0")}`, pipelineState: "COLD", status: null, leadScore: 20, lastScoredAt: null, fullName: null, company: null }));

describe("runStageRules, out of time", () => {
    let runStageRules: typeof import("./leadStageRules").runStageRules;
    let teams: Record<string, ReturnType<typeof leads>>;
    /** Scored leads per team, since the last call. */
    const scoredByTeam = () => {
        const counts: Record<string, number> = {};
        for (const [id] of scoreAndPersist.mock.calls) counts[id.split("-")[0]] = (counts[id.split("-")[0]] ?? 0) + 1;
        scoreAndPersist.mockClear();
        return counts;
    };

    beforeEach(async () => {
        vi.useFakeTimers();
        vi.resetModules();
        vi.clearAllMocks();
        ({ runStageRules } = await import("./leadStageRules"));
        prisma.organizationPolicy.findMany.mockImplementation(async () => Object.keys(teams).map((organizationId) => ({ organizationId })));
        leadsToRate.mockImplementation(async (team: string, after: string, take: number) => teams[team]!.filter((lead) => lead.id > after).slice(0, take));
        // Every group of ten takes 15 seconds.
        scoreAndPersist.mockImplementation(async (id: string) => { if (id.endsWith("0")) vi.setSystemTime(Date.now() + 15_000); });
    });
    afterEach(() => vi.useRealTimers());

    it("goes on where it stopped, and gives every team its turn", async () => {
        teams = { a: leads("a", 30), b: leads("b", 10), c: leads("c", 10) };

        await runStageRules();
        expect(scoredByTeam()).toEqual({ a: 20 });
        await runStageRules();
        expect(scoredByTeam()).toEqual({ a: 10, b: 10 });
        await runStageRules();
        expect(scoredByTeam()).toEqual({ c: 10, a: 10 });
    });

    it("gets further even when reading the leads takes all the time", async () => {
        teams = { a: leads("a", 20) };
        const read = leadsToRate.getMockImplementation()!;
        leadsToRate.mockImplementation(async (...args) => { vi.setSystemTime(Date.now() + 30_000); return read(...args); });

        await runStageRules();
        await runStageRules();

        expect(scoredByTeam()).toEqual({ a: 20 });
    });

    it("skips a team that fails, also when that team took all the time", async () => {
        teams = { a: leads("a", 10), b: leads("b", 10) };
        const read = leadsToRate.getMockImplementation()!;
        leadsToRate.mockImplementation(async (...args) => {
            if (args[0] !== "a") return read(...args);
            vi.setSystemTime(Date.now() + 30_000);
            throw new Error("canceling statement due to statement timeout");
        });

        await runStageRules();
        await runStageRules();

        expect(scoredByTeam()).toEqual({ b: 10 });
    });
});
