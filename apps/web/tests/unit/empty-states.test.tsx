import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

// Every prisma call answers "nothing there", so each page shows its empty state.
const { prisma } = vi.hoisted(() => {
    const model = new Proxy({}, { get: (_t, method) => async () => (method === "count" ? 0 : method === "findMany" || method === "groupBy" ? [] : null) });
    return { prisma: new Proxy({}, { get: () => model }) };
});
vi.mock("@/lib/db", () => ({ prisma }));
vi.mock("@/lib/auth", () => ({ getCurrentContext: async () => ({ userId: "u1", teamId: "t1" }) }));
vi.mock("@/modules/data-export/ui/ExportButton", () => ({ default: () => null }));

const hrefs = (html: string) => [...html.matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
const render = async (Page: any, searchParams: Record<string, string> = {}) =>
    renderToStaticMarkup(await Page({ searchParams }));

describe("empty states point to the next step", () => {
    it("campaigns", async () => {
        const Page = (await import("../../src/app/(dashboard)/campaigns/page")).default;
        const html = await render(Page);
        expect(html).toContain("No Campaigns Found");
        expect(html.split("No Campaigns Found")[1]).toContain('href="/campaigns/new"');
        const filtered = await render(Page, { search: "zzz" });
        expect(filtered.split("No Campaigns Found")[1] ?? "").not.toContain('href="/campaigns/new"');
        const blank = await render(Page, { search: "   " });
        expect(blank.split("No Campaigns Found")[1]).toContain('href="/campaigns/new"');
    });

    it("accounts", async () => {
        const Page = (await import("../../src/app/(dashboard)/accounts/page")).default;
        const html = await render(Page);
        expect(html).toContain("No Accounts Yet");
        expect(html.split("No Accounts Yet")[1]).toContain('href="/leads/import"');
        const filtered = await render(Page, { search: "zzz" });
        expect(filtered.split("No Accounts Yet")[1] ?? "").not.toContain('href="/leads/import"');
    });

    it("leads", async () => {
        const Page = (await import("../../src/app/(dashboard)/leads/page")).default;
        const html = await render(Page);
        const after = html.split("No Leads Found")[1] ?? "";
        expect(after).toContain('href="/leads/import"');
        expect(after).toContain('href="/leads/new"');
        const filtered = await render(Page, { search: "zzz" });
        expect(filtered.split("No Leads Found")[1] ?? "").not.toContain('href="/leads/import"');
        // The search form always sends op=equals, and sends empty fields; neither is a filter.
        const defaults = await render(Page, { search: "", op: "equals", value: "", property: "" });
        expect(defaults.split("No Leads Found")[1]).toContain('href="/leads/import"');
    });
});
