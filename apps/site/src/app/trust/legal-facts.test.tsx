import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import facts from "@craftmyfunnel/ui/legal-facts.json";
import PrivacyPage from "../privacy/page";
import DpaPage from "./dpa/page";
import SubprocessorsPage from "./subprocessors/page";
import { PRIVACY_CONTACT_EMAIL } from "@/lib/trust";
import { assertLegalFactsFilled } from "../../../config/legalFacts.mjs";

// Legal facts come from one file. A fact the owner has not supplied shows as [OWNER TO FILL].

const privacy = renderToStaticMarkup(<PrivacyPage />);
const dpa = renderToStaticMarkup(<DpaPage />);
const subprocessors = renderToStaticMarkup(<SubprocessorsPage />);

describe("legal pages render the shared facts", () => {
    it("shows the controller and privacy contact on the privacy page and DPA", () => {
        for (const html of [privacy, dpa]) {
            expect(html).toContain(facts.controller.name);
            expect(html).toContain(facts.controller.registeredAddress.replace(/&/g, "&amp;"));
            expect(html).toContain(`mailto:${facts.privacyContactEmail}`);
        }
        expect(PRIVACY_CONTACT_EMAIL).toBe(facts.privacyContactEmail);
    });

    it("lists every retention category on the privacy page", () => {
        for (const row of facts.retention) expect(privacy).toContain(row.category.replace(/&/g, "&amp;"));
    });

    it("lists every AI provider on the sub-processors page", () => {
        for (const provider of facts.aiProviders) expect(subprocessors).toContain(provider.name);
    });
});

describe("strict mode", () => {
    const filled = { controller: { name: "A", registeredAddress: "B" } };
    const gap = { controller: { name: "[OWNER TO FILL]", registeredAddress: "B" } };

    it("is off unless LEGAL_FACTS_STRICT is true", () => {
        expect(() => assertLegalFactsFilled(gap, {})).not.toThrow();
        expect(() => assertLegalFactsFilled(gap, { LEGAL_FACTS_STRICT: "false" })).not.toThrow();
    });

    it("fails on a placeholder and names it, and passes once filled", () => {
        expect(() => assertLegalFactsFilled(gap, { LEGAL_FACTS_STRICT: "true" })).toThrow(/controller\.name/);
        expect(() => assertLegalFactsFilled(filled, { LEGAL_FACTS_STRICT: "true" })).not.toThrow();
    });
});
