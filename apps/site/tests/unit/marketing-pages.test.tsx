import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import Home from "@/app/page";
import { ProductPage, productMetadata } from "@/components/marketing/site/ProductPage";
import IndustriesPage from "@/app/industries/page";
import AffiliatesPage from "@/app/affiliates/page";
import ContactPage from "@/app/contact/page";
import IndustryPage, { generateMetadata as industryMetadata } from "@/app/industries/[slug]/page";
import RegionPage, { generateMetadata as regionMetadata } from "@/app/regions/[slug]/page";
import { HOME } from "@/components/marketing/home/homeContent";
import { INDUSTRIES } from "@/lib/marketing/industries";
import { PRODUCTS } from "@/lib/marketing/products";
import { REGIONS } from "@/lib/marketing/regions";

vi.mock("next/navigation", () => ({
    usePathname: () => "/",
    useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
    useSearchParams: () => new URLSearchParams(),
    notFound: () => { throw new Error("NEXT_NOT_FOUND"); },
}));

const params = (slug: string) => ({ params: Promise.resolve({ slug }) });

describe("the public marketing pages render", () => {
    it("the home page", () => {
        expect(renderToStaticMarkup(<Home />)).toContain("<h1");
    });

    it("the home page asks for a website and shows all six workflow photos with their descriptions", () => {
        const html = renderToStaticMarkup(<Home />);
        expect(html).toContain('for="ph-website"');
        for (const { image } of HOME.workflow.steps) {
            expect(html).toContain(image.desktop);
            expect(html).toContain(image.mobile);
        }
        expect(html.match(/<h1/g)).toHaveLength(1);
        expect(html).toContain('id="how"');
        expect(html).toContain('id="start"');
    });

    it("the home page offers masking as a paid add-on", () => {
        const html = renderToStaticMarkup(<Home />);
        expect(html).toContain("The AI sees a placeholder.");
        expect(html).toContain("A paid add-on, off unless your workspace has it.");
        expect(html).not.toContain("An optional setting");
    });

    it("the home page claims no feature that is not built", () => {
        expect(renderToStaticMarkup(<Home />)).not.toMatch(/Pipedrive|Attio|Salesforce|phone number|credits|SIEM|air-gapped|signed (audit )?logs|never learns/i);
    });

    it("the affiliate page sends interest to the contact form and promises no commission", () => {
        const html = renderToStaticMarkup(<AffiliatesPage />);
        expect(html).toContain('href="/contact?topic=affiliate"');
        expect(html).toContain("Not live yet");
        expect(html).not.toMatch(/\d+\s*%/);
    });

    it("the contact form offers affiliate interest as a topic", () => {
        expect(renderToStaticMarkup(<ContactPage />)).toContain('<option value="affiliate">Affiliate / partner interest</option>');
    });

    it("the industries index lists every industry", () => {
        const html = renderToStaticMarkup(<IndustriesPage />);
        for (const { slug } of INDUSTRIES) expect(html).toContain(`/industries/${slug}`);
    });

    it.each(INDUSTRIES.map((i) => i.slug))("industry %s", async (slug) => {
        expect(renderToStaticMarkup(await IndustryPage(params(slug)))).toContain("<h1");
        expect((await industryMetadata(params(slug))).title).toBeTruthy();
    });

    it.each(REGIONS.map((r) => r.slug))("region %s", async (slug) => {
        expect(renderToStaticMarkup(await RegionPage(params(slug)))).toContain("<h1");
        expect((await regionMetadata(params(slug))).title).toBeTruthy();
    });

    it.each(PRODUCTS.map((p) => p.slug))("product %s", (slug) => {
        expect(renderToStaticMarkup(<ProductPage slug={slug} />)).toContain("<h1");
        expect(productMetadata(slug).title).toBeTruthy();
    });

    it("an unknown industry is a 404, not a blank page", async () => {
        await expect(IndustryPage(params("no-such-industry"))).rejects.toThrow("NEXT_NOT_FOUND");
    });
});
