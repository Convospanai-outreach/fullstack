import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import CopyrightPage from "./page";
import Footer from "@/components/Footer";
import sitemap from "../../sitemap";

const html = renderToStaticMarkup(<CopyrightPage />);

describe("/legal/copyright", () => {
    it("sends complaints and grievances to the admin mailbox with the right subject", () => {
        expect(html).toContain('href="mailto:admin@craftmyfunnel.live?subject=Complaint"');
        expect(html).toContain('href="mailto:admin@craftmyfunnel.live?subject=Grievance"');
    });

    it("states the response times and names no officer, leaving no gap on the page", () => {
        expect(html).not.toMatch(/Grievance Officer|OWNER TO FILL/);
        expect(html).toContain("24 hours");
        expect(html).toContain("15 days");
    });

    it("marks the text for lawyer review and claims no registered agent or compliance", () => {
        expect(html).toContain("[LAWYER REVIEW]");
        expect(html).not.toMatch(/registered (DMCA )?agent|complian(t|ce)|certified|guarantee/i);
    });

    it("is linked from the footer and listed in the sitemap", async () => {
        expect(renderToStaticMarkup(<Footer hideCTA />)).toContain('href="/legal/copyright"');
        expect((await sitemap()).some((e) => e.url.endsWith("/legal/copyright"))).toBe(true);
    });
});
