import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import BlogPostPage from "../../src/app/blog/[slug]/page";
import LocationCityPage from "../../src/app/locations/[city]/page";
import Footer from "../../src/components/Footer";
import { getBlogPosts } from "../../src/lib/blog";
import { CITIES_MATRIX } from "../../src/lib/locations";

describe("blog posts", () => {
    it.each(getBlogPosts().map((post) => post.slug))("renders %s without raw table marks or a verified label", async (slug) => {
        const html = renderToStaticMarkup(await BlogPostPage({ params: Promise.resolve({ slug }) }));
        expect(html).not.toMatch(/\|\s*:?-{3,}/);
        expect(html).not.toContain("Verified AI Guide");
    });

    it("renders a markdown table as a table", async () => {
        const slug = "the-complete-guide-to-email-deliverability-for-ai-generated-cold-outreach";
        expect(renderToStaticMarkup(await BlogPostPage({ params: Promise.resolve({ slug }) }))).toContain("<table>");
    });
});

describe("city pages", () => {
    it.each(CITIES_MATRIX.map((city) => city.slug))("%s publishes no local office or FAQ structured data", async (city) => {
        const html = renderToStaticMarkup(await LocationCityPage({ params: Promise.resolve({ city }) }));
        expect(html).toContain("BreadcrumbList");
        expect(html).not.toMatch(/LocalBusiness|ProfessionalService|FAQPage|"telephone"/);
    });
});

describe("footer", () => {
    it.each(["/about", "/blog", "/careers", "/regions/uae", "/regions/canada", "/locations"])("links to %s", (href) => {
        expect(renderToStaticMarkup(<Footer hideCTA />)).toContain(`href="${href}"`);
    });
});
