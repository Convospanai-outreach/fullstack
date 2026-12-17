// @vitest-environment jsdom
// Review findings on ICP fit: clearing only orphaned scores, and what the NetJana card shows.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { NetjanaIntelCard } from "@/components/leads/NetjanaIntelCard";
import { clearIcpFit, clearOrphanedFit } from "@/lib/icpScoring";

const sqlOf = (clear: (db: never) => unknown) => {
    const $executeRaw = vi.fn();
    clear({ $executeRaw } as never);
    return ($executeRaw.mock.calls[0]![0] as string[]).join("?");
};
const orphaned = /NOT EXISTS \(SELECT 1 FROM "Campaign" c WHERE c\."id" = "Lead"\."campaignId" AND c\."icpId" IS NOT NULL\)/;

describe("clearing stored fit", () => {
    it("spares a lead that is in a campaign with an ICP by the time of the write", () => {
        // An ICP of another team does not count: its leads are cleared too.
        expect(sqlOf((db) => clearIcpFit(db, "team-a", ["l1"]))).toMatch(/NOT EXISTS[\s\S]*JOIN "ICP" i ON i\."id" = c\."icpId"[\s\S]*i\."teamId" = "Lead"\."teamId"/);
        expect(sqlOf((db) => clearOrphanedFit(db, "team-a"))).toMatch(orphaned);
    });
});

describe("NetJana card", () => {
    const signals = { domain: "a.com", checkedAt: "2026-12-10T00:00:00.000Z", values: { running_ads: { present: true } } };

    it("shows website findings for a lead NetJana did not import", () => {
        expect(renderToStaticMarkup(<NetjanaIntelCard lead={{ domain: "a.com", enrichedData: { websiteSignals: signals } }} />)).toContain("Running ads");
    });

    it("says when the latest check failed and older findings are shown", () => {
        const enrichedData = { websiteSignals: { ...signals, failedAt: signals.checkedAt } };
        expect(renderToStaticMarkup(<NetjanaIntelCard lead={{ domain: "a.com", enrichedData }} />)).toContain("Latest check could not read the site");
    });
});
