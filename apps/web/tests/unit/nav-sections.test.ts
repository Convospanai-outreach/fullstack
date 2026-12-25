import { existsSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { PRODUCT_FLAGS } from "@/lib/productFlags";
import { NAV_SECTIONS, SETTINGS_GROUPS, sectionForPath, visibleTabs } from "@/lib/navSections";

const APP = path.resolve(__dirname, "../../src/app");
const SITE = path.resolve(__dirname, "../../../site/src/app");
const pageExists = (href: string) =>
    existsSync(path.join(APP, "(dashboard)", href, "page.tsx")) || existsSync(path.join(APP, href, "page.tsx")) ||
    (href === "/docs/api" && existsSync(path.join(SITE, href, "page.tsx")));

const settingsHrefs = SETTINGS_GROUPS.flatMap((group) => group.links.map((link) => link.href));
const tabHrefs = NAV_SECTIONS.flatMap((section) => section.tabs.map((tab) => tab.href));

describe("navigation sections", () => {
    it("includes Replies and Follow-ups in Settings navigation", () => {
        expect(settingsHrefs).toContain("/settings/replies");
        expect(pageExists("/settings/replies")).toBe(true);
    });

    it("keeps the member sidebar at 9 entries or fewer (sections + Settings)", () => {
        expect(NAV_SECTIONS.length + 1).toBeLessThanOrEqual(9);
    });

    it("orders the funnel sections Find, Engage, Respond, Convert", () => {
        const funnel = NAV_SECTIONS.filter((section) => section.step).map((section) => [section.step, section.key]);
        expect(funnel).toEqual([[1, "find"], [2, "engage"], [3, "respond"], [4, "convert"]]);
    });

    it("lists every page in exactly one place", () => {
        const all = [...tabHrefs, ...settingsHrefs];
        expect(all.length).toBe(new Set(all).size);
    });

    it("keeps the sidebar links the welcome tour points at", () => {
        const sectionHrefs = NAV_SECTIONS.map((section) => section.tabs[0]!.href);
        for (const href of ["/dashboard", "/inbox", "/leads", "/templates"]) expect(sectionHrefs, href).toContain(href);
    });

    it("points every tab and settings link at a page that exists", () => {
        for (const href of [...tabHrefs, ...settingsHrefs]) expect(pageExists(href), href).toBe(true);
    });

    it("keeps every former sidebar destination one tab or settings link away", () => {
        // The previous sidebar's entries (Admin and Monitoring moved to the admin console / ⌘K,
        // Approvals to an Inbox tab, Tools to Labs in the Help menu).
        const former = [
            "/inbox", "/dashboard", "/leads", "/accounts", "/icp-builder", "/templates", "/landing-agent",
            "/campaigns", "/automations", "/pipeline", "/calendar", "/intel", "/analytics/roi", "/governance",
            "/settings/audit", "/settings/team", "/billing",
            // CRM was already hidden from the sidebar during the email-first beta.
            ...(PRODUCT_FLAGS.emailFirstBeta ? [] : ["/settings/crm"]),
        ];
        const reachable = new Set([...tabHrefs, ...settingsHrefs]);
        for (const href of former) expect(reachable.has(href), href).toBe(true);
    });

    it("finds the section for nested pages", () => {
        expect(sectionForPath("/leads/import")?.key).toBe("find");
        expect(sectionForPath("/intel")?.key).toBe("find");
        expect(sectionForPath("/approvals")?.key).toBe("respond");
        expect(sectionForPath("/analytics/journey")?.key).toBe("measure");
        expect(sectionForPath("/landing-agent/abc123")?.key).toBe("create");
        expect(sectionForPath("/agents/swarm")?.key).toBe("automate");
        expect(sectionForPath("/calendar")?.key).toBe("convert");
        expect(sectionForPath("/settings/team")).toBeUndefined();
        expect(sectionForPath("/leadsx")).toBeUndefined();
    });

    it("lists the channels under Engage, whether or not they're on", () => {
        const engage = NAV_SECTIONS.find((section) => section.key === "engage")!;
        expect(engage.tabs.map((tab) => tab.href)).toEqual(["/campaigns", "/linkedin-runner", "/whatsapp", "/caller"]);
    });

    it("lists the channel report under Measure, for everyone", () => {
        const measure = NAV_SECTIONS.find((section) => section.key === "measure")!;
        expect(measure.tabs).toContainEqual({ label: "Channels", href: "/analytics/channels" });
    });

    it("lists the product report beside the channels, for everyone", () => {
        const measure = NAV_SECTIONS.find((section) => section.key === "measure")!;
        const labels = visibleTabs(measure, {}).map((tab) => tab.label);
        expect(labels.slice(labels.indexOf("Channels"), labels.indexOf("Channels") + 2)).toEqual(["Channels", "Products"]);
        expect(measure.tabs).toContainEqual({ label: "Products", href: "/analytics/products" });
    });

    it("lists the Growth Pulse first in Measure while its switch is on, and leaves it out otherwise", () => {
        const measure = NAV_SECTIONS.find((section) => section.key === "measure")!;
        expect(visibleTabs(measure, { growthPulse: true })[0]).toMatchObject({ label: "Growth Pulse", href: "/analytics/pulse" });
        for (const off of [{}, { growthPulse: false }, undefined]) expect(visibleTabs(measure, off)[0]!.href).toBe("/analytics/roi");
        for (const section of NAV_SECTIONS.filter((item) => item !== measure)) expect(visibleTabs(section, {})).toEqual(section.tabs);
    });

    it("puts system tools under Settings > Labs", () => {
        const labs = SETTINGS_GROUPS.find((group) => group.label === "Labs")!;
        expect(labs.links.map((link) => link.href)).toEqual(
            expect.arrayContaining(["/tools", "/jobs", "/edge", "/runtime", "/sovereign", "/scraper-bridge", "/marketplace"])
        );
    });
});
