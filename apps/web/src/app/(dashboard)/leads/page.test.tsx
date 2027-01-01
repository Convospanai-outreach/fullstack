import { renderToStaticMarkup } from "react-dom/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
    lead: { findMany: vi.fn(), count: vi.fn() },
    leadProperty: { findFirst: vi.fn(), findMany: vi.fn() },
    featureFlag: { findUnique: vi.fn() },
}));

vi.mock("@/lib/db", () => ({ prisma: db }));
vi.mock("@/lib/auth", () => ({ getCurrentContext: async () => ({ userId: "u1", teamId: "t1" }) }));
vi.mock("@/components/leads/LeadsSelectionGrid", () => ({
    default: ({ leads }: { leads: { id: string }[] }) => <div>{leads.map((lead) => `[${lead.id}]`).join("")}</div>,
}));
vi.mock("@/components/leads/FindEmailsButton", () => ({ FindEmailsButton: () => null }));
vi.mock("@/components/netjana/NetjanaLeadsLink", () => ({ NetjanaLeadsLink: () => null }));

import LeadsPage from "./page";

// 250 leads, best fit first, so the order is the same for both sorts.
const all = Array.from({ length: 250 }, (_, i) => ({ id: `lead${i + 1}`, icpFitScore: 100 - Math.floor(i / 5), intentScore: 0, enrichedData: null }));

const render = async (searchParams: Record<string, string>) => renderToStaticMarkup(await LeadsPage({ searchParams }));

describe("Leads page paging", () => {
    beforeEach(() => {
        db.lead.findMany.mockReset().mockImplementation(async ({ where, skip = 0, take }: any) =>
            where.id ? all.filter((lead) => where.id.in.includes(lead.id)) : all.slice(skip, skip + take));
        db.lead.count.mockReset().mockResolvedValue(all.length);
        db.leadProperty.findMany.mockResolvedValue([]);
        db.featureFlag.findUnique.mockResolvedValue(null);
    });

    it("shows the first 100 with a link to the next page that keeps the filters", async () => {
        const html = await render({ company: "Acme" });
        expect(html).toContain("[lead1]");
        expect(html).toContain("[lead100]");
        expect(html).not.toContain("[lead101]");
        expect(html).toContain("Page 1 of 3");
        expect(html).toContain('href="/leads?company=Acme&amp;page=2"');
        expect(html).not.toContain(">Previous<");
    });

    it("shows the leads after the first 100", async () => {
        const html = await render({ page: "3" });
        expect(html).toContain("[lead201]");
        expect(html).toContain("[lead250]");
        expect(html).not.toContain("[lead200]");
        expect(html).toContain('href="/leads?page=2"');
        expect(html).not.toContain(">Next<");
    });

    it("pages the priority order too", async () => {
        const html = await render({ sort: "priority", page: "2" });
        expect(html).toContain("[lead101]");
        expect(html).toContain("[lead200]");
        expect(html).not.toContain("[lead100]");
        expect(html).not.toContain("[lead201]");
    });

    it("reaches unscored leads past the first priority batch", async () => {
        const unscored = Array.from({ length: 600 }, (_, i) => ({ id: `lead${i + 1}`, icpFitScore: null, intentScore: 0, enrichedData: null }));
        db.lead.findMany.mockImplementation(async ({ where, skip = 0, take }: any) =>
            where.id ? unscored.filter((lead) => where.id.in.includes(lead.id)) : unscored.slice(skip, skip + take));
        db.lead.count.mockResolvedValue(unscored.length);

        const html = await render({ sort: "priority", page: "6" });

        expect(html).toContain("[lead501]");
        expect(html).toContain("[lead600]");
    });

    it("reads a bad page number as the first page", async () => {
        expect(await render({ page: "-4" })).toContain("Page 1 of 3");
    });

    it("links back to the last page when the page is past the end", async () => {
        const html = await render({ page: "9" });
        expect(html).toContain('href="/leads?page=3"');
    });
});
