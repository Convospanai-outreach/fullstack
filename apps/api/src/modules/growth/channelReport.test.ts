import { beforeEach, describe, expect, it, vi } from "vitest";

const { queryRaw } = vi.hoisted(() => ({ queryRaw: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { $queryRaw: queryRaw } }));

import { SENT_EMAIL_STATUSES, WON_STATUSES } from "@/modules/analytics/service/analyticsService";
import { getChannelReport, rate } from "./channelReport";

const FROM = new Date("2026-12-01T00:00:00.000Z");
const TO = new Date("2026-12-08T00:00:00.000Z");
const group = (source: string | null, leads: number, contacted: number, csvImported = false) =>
    ({ source, csvImported, leads, contacted, replied: 0, meetings: 0, won: 0, undatedWins: 0, dealValue: 0 });

describe("rate", () => {
    it("gives a percentage only when the bottom number is 20 or more", () => {
        expect(rate(5, 19)).toBeNull();
        expect(rate(5, 20)).toBe(25);
        expect(rate(1, 30)).toBe(3.3);
        expect(rate(0, 0)).toBeNull();
    });
});

describe("getChannelReport", () => {
    let leads: ReturnType<typeof group>[];
    beforeEach(() => {
        leads = [group("landing_page", 15, 10), group("Landing_Page", 5, 5), group(null, 4, 1), group(null, 3, 0, true)];
        queryRaw.mockReset().mockImplementation(async (sql: { sql: string }) => (sql.sql.includes('FROM "Order"') ? [] : leads));
    });

    it("adds the spellings of one channel together and gives rates from their sum", async () => {
        const report = await getChannelReport("team-1", { from: FROM, to: TO }, TO);
        const current = (key: string) => report.channels.find((channel) => channel.key === key)!.current;
        expect(current("landing_pages")).toMatchObject({ leads: 20, contacted: 15, rates: { contacted: 75, replied: 0, meetings: 0, won: 0 } });
        expect(current("not_recorded")).toMatchObject({ leads: 4, contacted: 1, rates: null });
        expect(current("imported")).toMatchObject({ leads: 3, rates: null });
        expect(report.totals.current).toMatchObject({ leads: 27, contacted: 16 });
    });

    it("passes the team, the dates and the shared status lists as parameters", async () => {
        await getChannelReport("team-1", { from: FROM, to: TO }, TO);
        expect(queryRaw).toHaveBeenCalledTimes(4);
        for (const [query] of queryRaw.mock.calls) {
            expect(query.values).toContain("team-1");
            expect(query.sql).not.toContain("team-1");
        }
        const values = queryRaw.mock.calls.flatMap(([query]) => query.values);
        expect(values).toEqual(expect.arrayContaining([FROM, TO, ...SENT_EMAIL_STATUSES, ...WON_STATUSES]));
    });
});
