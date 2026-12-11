import { describe, expect, it, vi } from "vitest";
import { saveIcpFit } from "@/lib/icpScoring";

describe("web fit write", () => {
    it("writes only while the lead is still under that ICP and the criteria are unchanged", () => {
        const $executeRaw = vi.fn();
        saveIcpFit({ $executeRaw } as never, "icp-1", { jobTitles: ["CFO"] }, { id: "l1", jobTitle: "CFO" });
        const [strings, ...values] = $executeRaw.mock.calls[0]!;
        const sql = (strings as string[]).join("?");
        expect(sql).toMatch(/"campaignId" IN \(SELECT "id" FROM "Campaign" WHERE "icpId" = \?\)/);
        expect(sql).toMatch(/EXISTS \(SELECT 1 FROM "ICP" WHERE "id" = \? AND "criteria"::jsonb = \?::jsonb FOR SHARE\)/);
        expect(values.slice(-3)).toEqual(["icp-1", "icp-1", JSON.stringify({ jobTitles: ["CFO"] })]);
    });
});
