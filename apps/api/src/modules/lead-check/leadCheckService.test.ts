import { beforeEach, describe, expect, it, vi } from "vitest";

const { db, judgeLeadFit, wakeHeldWork } = vi.hoisted(() => ({
    db: { $queryRaw: vi.fn(), leadCheck: { upsert: vi.fn(), updateMany: vi.fn() } },
    judgeLeadFit: vi.fn(),
    wakeHeldWork: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("./leadGate", () => ({ wakeHeldWork }));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/ai/jev", () => ({ NOUL_YES: 0.7, judgeLeadFit }));

import { LEAD_CHECK_VERSION } from "../../../../../packages/db/leadCheck";
import { runLeadChecks } from "./leadCheckService";

const now = new Date("2026-12-22T10:00:00Z");
const hoursAgo = (h: number) => new Date(now.getTime() - h * 3_600_000);
const criteria = { buyerTitles: ["Facility Head"], industries: ["Healthcare"], geographies: ["India"] };
const fine = { noSay: 0.1, outsideIndustry: 0.1, sellerOrCompetitor: 0.1 };

/** One row the way the sweep's query returns it: a lead that passes the fixed rules, never checked. */
const row = (over: Record<string, unknown> = {}) => ({
    leadId: "lead-1", teamId: "team-a", icpId: "icp-1",
    jobTitle: "Facility Head", location: "Mumbai, India", domain: "acme.example", company: "Acme Hospitals", enrichedData: { industry: "Healthcare" },
    leadUpdatedAt: hoursAgo(1), icpUpdatedAt: hoursAgo(5), criteria,
    offer: { products_or_services: ["Facility management"], value_proposition: "One vendor for the whole building" }, offerKey: "offer-1",
    verdict: null, inputKey: null, waitingSince: null,
    ...over,
});
const due = (...rows: Record<string, unknown>[]) => db.$queryRaw.mockReset().mockResolvedValueOnce(rows).mockResolvedValue([]);
const saved = (n = 0) => db.leadCheck.upsert.mock.calls[n]![0].create;

/** The row as stored after a first sweep, to be swept again. */
async function afterFirstSweep(over: Record<string, unknown> = {}) {
    due(row(over));
    await runLeadChecks(now);
    const { verdict, inputKey, waitingSince } = saved();
    vi.clearAllMocks();
    return row({ ...over, verdict, inputKey, waitingSince });
}

beforeEach(() => {
    vi.resetAllMocks();
    judgeLeadFit.mockResolvedValue(fine);
    db.leadCheck.updateMany.mockResolvedValue({ count: 1 });
});

describe("runLeadChecks", () => {
    it("does one read and nothing else when no lead or audience changed", async () => {
        due();
        await expect(runLeadChecks(now)).resolves.toEqual({ checked: 0, waiting: 0 });
        expect(db.$queryRaw).toHaveBeenCalledOnce();
        expect(db.leadCheck.upsert).not.toHaveBeenCalled();
    });

    it("saves a Pass once Jev finds no reason against the lead", async () => {
        due(row());
        await runLeadChecks(now);

        expect(saved()).toMatchObject({ teamId: "team-a", leadId: "lead-1", icpId: "icp-1", verdict: "PASS", reason: "fits", score: 100, known: 3, specified: 3, checkedAt: now, waitingSince: null });
        expect(saved().facts).toMatchObject({ jobTitle: "Facility Head", company: "Acme Hospitals", industry: "Healthcare", location: "Mumbai, India" });
        expect(db.leadCheck.upsert.mock.calls[0]![0].where).toEqual({ leadId_icpId: { leadId: "lead-1", icpId: "icp-1" }, teamId: "team-a" });
    });

    it("stores which version of the lead and the audience was read, so a change made meanwhile shows the verdict as out of date", async () => {
        due(row());
        await runLeadChecks(now);
        expect(saved()).toMatchObject({ leadUpdatedAt: hoursAgo(1), icpUpdatedAt: hoursAgo(5) });
        expect(db.leadCheck.upsert.mock.calls[0]![0].update).toMatchObject({ leadUpdatedAt: hoursAgo(1), icpUpdatedAt: hoursAgo(5) });
    });

    it("gives Jev only the title, company, industry, audience and what the team sells", async () => {
        due(row({ enrichedData: { industry: "Healthcare", employee_count: 500, crystalKnows: { secret: "x" } } }));
        await runLeadChecks(now);
        expect(judgeLeadFit).toHaveBeenCalledExactlyOnceWith({
            person: { jobTitle: "Facility Head", company: "Acme Hospitals", industry: "Healthcare" },
            audience: { titles: ["Facility Head"], industries: ["Healthcare"] },
            weSell: "Facility management. One vendor for the whole building",
        }, "team-a");
    });

    it("does not ask Jev about a lead the fixed rules reject or hold", async () => {
        due(row({ jobTitle: "Software Engineer" }), row({ leadId: "lead-2", jobTitle: null }), row({ leadId: "lead-3", criteria: {} }));
        await runLeadChecks(now);
        expect(judgeLeadFit).not.toHaveBeenCalled();
        expect([0, 1, 2].map((n) => saved(n).verdict)).toEqual(["REJECT", "REVIEW", "NOT_READY"]);
    });

    it.each([
        ["noSay", "jev_no_say", 'Jev: this title has no say in buying: "Facility Head"'],
        ["outsideIndustry", "jev_outside_industry", "Jev: the company is outside your target industry"],
        ["sellerOrCompetitor", "jev_seller", "Jev: may be a seller, supplier or competitor"],
    ])("holds the lead for a person when Jev is 70%% sure of %s", async (question, reason, label) => {
        judgeLeadFit.mockResolvedValue({ ...fine, [question]: 0.7 });
        due(row());
        await runLeadChecks(now);
        expect(saved()).toMatchObject({ verdict: "REVIEW", reason, label });
    });

    it("lets a lead through when Jev is less than 70% sure", async () => {
        judgeLeadFit.mockResolvedValue({ noSay: 0.69, outsideIndustry: 0.69, sellerOrCompetitor: 0.69 });
        due(row());
        await runLeadChecks(now);
        expect(saved().verdict).toBe("PASS");
    });

    it("does not count an industry answer when the audience names no industry", async () => {
        judgeLeadFit.mockResolvedValue({ ...fine, outsideIndustry: 0.95 });
        due(row({ criteria: { buyerTitles: ["Facility Head"], geographies: ["India"] } }));
        await runLeadChecks(now);
        expect(saved().verdict).toBe("PASS");
    });

    it("only marks the check as current when nothing the verdict is made from changed", async () => {
        const again = await afterFirstSweep();
        due({ ...again, leadUpdatedAt: now, enrichedData: { industry: "Healthcare", icpFit: { fit: 100 }, crystalKnows: {} } });

        await expect(runLeadChecks(now)).resolves.toEqual({ checked: 0, waiting: 0 });

        expect(judgeLeadFit).not.toHaveBeenCalled();
        expect(db.leadCheck.upsert).not.toHaveBeenCalled();
        expect(db.leadCheck.updateMany).toHaveBeenCalledExactlyOnceWith({
            where: { leadId: "lead-1", icpId: "icp-1", teamId: "team-a", inputKey: again.inputKey },
            data: { leadUpdatedAt: now, icpUpdatedAt: hoursAgo(5), checkedAt: now, updatedAt: now },
        });
    });

    it.each([
        ["title", { jobTitle: "Facility Director" }],
        ["company", { company: "Beta Labs" }],
        ["audience", { criteria: { ...criteria, companySizes: ["51-200"], mustHaves: ["role"] } }],
        ["offer of the team", { offerKey: "offer-2" }],
    ])("checks again when the %s changed", async (_what, change) => {
        const again = await afterFirstSweep();
        due({ ...again, ...change });
        await runLeadChecks(now);
        expect(db.leadCheck.upsert).toHaveBeenCalledOnce();
        expect(saved().inputKey).not.toBe(again.inputKey);
    });

    it("starts the key with the rules version and the offer, which is how the sweep finds checks made from older ones", async () => {
        due(row());
        await runLeadChecks(now);
        expect(saved().inputKey).toMatch(new RegExp(`^${LEAD_CHECK_VERSION}:offer-1:[0-9a-f]{64}$`));
    });

    it("makes the held messages of a lead due once it is Pass, and leaves those of other leads", async () => {
        due(row(), row({ leadId: "lead-2", jobTitle: "Software Engineer" }), row({ leadId: "lead-3", jobTitle: null }));
        await runLeadChecks(now);
        expect(wakeHeldWork).toHaveBeenCalledExactlyOnceWith(["lead-1"]);
    });

    it("does the same for a lead whose label a person said yes to before, not for one they said no to", async () => {
        due(row({ jobTitle: "Sr. Manager" }), row({ leadId: "lead-2", jobTitle: "Software Engineer" }));
        db.$queryRaw.mockResolvedValueOnce([{ leadId: "lead-1", decision: "PASS" }, { leadId: "lead-2", decision: "REJECT" }]);
        await runLeadChecks(now);
        expect(db.$queryRaw.mock.calls[1]![0].values).toContainEqual(["lead-1", "lead-2"]);
        expect(wakeHeldWork).toHaveBeenCalledExactlyOnceWith(["lead-1"]);
    });

    it("never writes a decision when it saves a verdict, so it cannot wipe one made meanwhile", async () => {
        due(row());
        await runLeadChecks(now);
        for (const data of [db.leadCheck.upsert.mock.calls[0]![0].update, saved()]) {
            for (const field of ["decision", "decidedById", "decidedAt"]) expect(data).not.toHaveProperty(field);
        }
    });

    describe("when Jev does not answer", () => {
        beforeEach(() => { judgeLeadFit.mockRejectedValue(new Error("JEV_API_KEY is not set")); });

        it("makes the lead wait, never pass", async () => {
            due(row());
            await expect(runLeadChecks(now)).resolves.toEqual({ checked: 1, waiting: 1 });
            expect(saved()).toMatchObject({ verdict: "WAITING", reason: "jev_waiting", waitingSince: now });
        });

        it("asks again on a later sweep and keeps when the waiting began", async () => {
            const again = await afterFirstSweep();
            due({ ...again, waitingSince: hoursAgo(23) });
            await runLeadChecks(now);
            expect(judgeLeadFit).toHaveBeenCalledOnce();
            expect(saved()).toMatchObject({ verdict: "WAITING", waitingSince: hoursAgo(23) });
        });

        it("passes the lead once Jev answers", async () => {
            const again = await afterFirstSweep();
            judgeLeadFit.mockResolvedValue(fine);
            due(again);
            await runLeadChecks(now);
            expect(saved()).toMatchObject({ verdict: "PASS", waitingSince: null });
        });

        it("sends the lead to a person after a day, and does not start the day over when the lead is edited", async () => {
            const again = await afterFirstSweep();
            due({ ...again, waitingSince: hoursAgo(24), jobTitle: "Head of Facilities" });
            await runLeadChecks(now);
            expect(saved()).toMatchObject({ verdict: "REVIEW", reason: "jev_no_answer", label: "No answer from Jev for a day", waitingSince: null });
        });

        it("stops calling after one group where every call failed, so a dead service cannot hold the worker", async () => {
            due(...Array.from({ length: 35 }, (_, i) => row({ leadId: `lead-${i}` })));
            await expect(runLeadChecks(now)).resolves.toEqual({ checked: 35, waiting: 35 });
            expect(judgeLeadFit).toHaveBeenCalledTimes(10);
        });
    });

    it("asks Jev about at most 50 leads a sweep and leaves the rest for the next one", async () => {
        due(...Array.from({ length: 60 }, (_, i) => row({ leadId: `lead-${i}` })));
        await expect(runLeadChecks(now)).resolves.toEqual({ checked: 50, waiting: 0 });
        expect(judgeLeadFit).toHaveBeenCalledTimes(50);
        expect(db.leadCheck.upsert).toHaveBeenCalledTimes(50);
    });

    it("carries on with the other leads when one was deleted meanwhile", async () => {
        db.leadCheck.upsert.mockRejectedValueOnce(new Error("Foreign key constraint violated")).mockResolvedValue({});
        due(row({ jobTitle: "Software Engineer" }), row({ leadId: "lead-2", jobTitle: "Software Engineer" }));
        await expect(runLeadChecks(now)).resolves.toEqual({ checked: 1, waiting: 0 });
    });
});
