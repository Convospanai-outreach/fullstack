// @vitest-environment jsdom
import { act, StrictMode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { goTo } = vi.hoisted(() => ({ goTo: vi.fn() }));
vi.mock("@/lib/goTo", () => ({ goTo }));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/lib/api/browserBase", () => ({ getBrowserApiBase: () => "/api", getBrowserApiUrl: (path: string) => path }));
vi.mock("@/components/dashboard/SectionTabs", () => ({ useLiveFeatureKeys: () => new Set() }));
vi.mock("@/components/setup/SetupIntro", () => ({ SetupIntro: () => null }));
vi.mock("@/components/setup/HourglassBuddy", () => ({ HourglassBuddy: () => null }));

import SetupWizardPage from "./page";

(globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;

const AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth?client_id=made-up";
const SCANNED = Array.from({ length: 10 }, (_, i) => `guess ${i}`);
const profile = {
    company_name: "Acme Test", value_proposition: "", campaign_seed: { opening_hook: "", signal_keywords: SCANNED, subject_line_variants: [] },
    icp_primary: { industry: "", company_size: "", buyer_title: "", trigger_event: "", pain_statement: "" },
};
// Made-up values that must never leave the page's memory.
const status = {
    teamId: "team-1", userId: "user-1", hasAccount: true, isEmailVerified: true, leadCount: 0, campaignCount: 0, branding: {}, teamName: "Team",
    aiConfig: { apiKey: "made-up-ai-key", smtpConfig: { user: "sender@acme.test" } },
};

let authUrl: string | null;
let sites: string[];
let terms: { term: string; clicks: number; impressions: number }[];
let connectFails: boolean;
let signedInAs: { teamId?: string; userId?: string };
const sent = vi.fn();
const container = document.createElement("div");
let root: Root | null = null;

const json = (body: unknown, ok = true) => ({ ok, status: ok ? 200 : 422, json: async () => body });
const server = async (url: string, init?: RequestInit) => {
    if (url.endsWith("/setup/status")) return json({ ...status, ...signedInAs });
    if (url.endsWith("/setup/scan")) return json({ profile });
    if (!url.endsWith("/setup/google-terms")) return json({ mailboxes: [] });
    if (init?.method !== "POST") return json({ authUrl });
    const body = JSON.parse(String(init.body));
    sent(body);
    if (!body.code) return json({ terms });
    return connectFails ? json({ error: "Google did not answer as expected." }, false) : json({ sites, sealed: "sealed" });
};

const open = async (address: string) => {
    if (root) act(() => root!.unmount());
    window.history.replaceState({}, "", address);
    root = createRoot(container);
    // As in development, where React runs every effect twice.
    await act(async () => root!.render(<StrictMode><SetupWizardPage /></StrictMode>));
};
const button = (label: string) => [...container.querySelectorAll("button")].find((b) => b.textContent?.trim() === label);
const press = (label: string) => act(async () => button(label)!.click());
const keywords = () => [...container.querySelectorAll("label")].find((l) => l.textContent?.startsWith("Keywords to find"))?.querySelector("input")?.value.split(", ");
const tick = (term: string) => act(async () => [...container.querySelectorAll("li label")].find((l) => l.textContent?.startsWith(term))!.querySelector("input")!.click());

const typeWebsite = (address: string) => act(async () => {
    const website = container.querySelector<HTMLInputElement>('input[placeholder="yourcompany.com"]')!;
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(website, address);
    website.dispatchEvent(new Event("input", { bubbles: true }));
});

async function scan(address = "acme.test") {
    await open("/setup?step=15");
    await typeWebsite(address);
    await press("Scan my website");
}

/** Scans the website, leaves for Google and returns the `state` sent there. */
async function leaveForGoogle(address?: string) {
    await scan(address);
    await press("Use search terms from Google");
    return new URL(goTo.mock.calls[0]![0]).searchParams.get("state")!;
}

/** The same, then comes back signed in. */
async function signIn(address?: string) {
    const state = await leaveForGoogle(address);
    await open(`/setup?state=${state}&code=made-up-code`);
}
const sitesRead = () => sent.mock.calls.flatMap(([body]) => (body.site ? [body.site] : []));
const offered = () => [...container.querySelectorAll("select option")].map((o) => o.getAttribute("value")).filter(Boolean);

beforeEach(() => {
    authUrl = AUTH_URL;
    sites = ["sc-domain:acme.test"];
    terms = [{ term: "cnc machine", clicks: 3, impressions: 40 }, { term: "lathe", clicks: 0, impressions: 9 }];
    connectFails = false;
    signedInAs = {};
    document.body.appendChild(container);
    vi.stubGlobal("fetch", vi.fn(server));
});
afterEach(() => {
    act(() => root?.unmount());
    root = null;
    container.remove();
    sessionStorage.clear();
    window.history.replaceState({}, "", "/");
    vi.unstubAllGlobals();
    vi.useRealTimers();
    vi.clearAllMocks();
});

describe("Google search terms in setup", () => {
    it("brings the scan back after Google and puts the picked terms first, within the limit", async () => {
        const state = await leaveForGoogle();
        await open(`/setup?state=${state}&code=made-up-code`);

        expect(window.location.search).toBe("");
        expect(container.querySelector("h2")?.textContent).toBe("Scan Your Website");
        expect(keywords()).toEqual(SCANNED);
        expect(sent.mock.calls.map(([body]) => body)).toEqual([{ code: "made-up-code" }, { sealed: "sealed", site: "sc-domain:acme.test" }]);

        expect([...container.querySelectorAll('[role="status"]')].map((s) => s.textContent)).toContain("2 search terms found.");

        await tick("lathe");
        await press("Add 1 to keywords");
        expect(keywords()).toEqual(["lathe", ...SCANNED.slice(0, 9)]);
        await tick("lathe");
        await press("Add 1 to keywords");
        expect(keywords()).toEqual(["lathe", ...SCANNED.slice(0, 9)]);
    });

    it("keeps only the scan in the browser while the user is at Google", async () => {
        await leaveForGoogle();
        const kept = Object.values({ ...sessionStorage }).join();

        expect(kept).toContain("Acme Test");
        expect(kept).not.toMatch(/made-up-ai-key|sender@acme\.test|step3|step6/);
    });

    it.each([
        ["a domain entry", "acme.test", "sc-domain:acme.test"],
        ["a domain entry, for one of its subdomains", "blog.acme.test", "sc-domain:acme.test"],
        ["an address entry, whatever its http or www", "https://acme.test/pricing", "http://www.acme.test/"],
    ])("reads the scanned website by itself from %s", async (_name, address, entry) => {
        sites = ["http://someone.example.com/", "sc-domain:other.test", entry];
        await signIn(address);

        expect(sitesRead()).toEqual([entry]);
        expect(container.querySelector("select")).toBeNull();
        expect(container.textContent).not.toContain("other.test");
    });

    it.each([
        ["its own address entry over a parent's domain entry", ["sc-domain:acme.test", "https://shop.acme.test/"], "https://shop.acme.test/"],
        ["its own domain entry over a parent's", ["sc-domain:acme.test", "sc-domain:shop.acme.test"], "sc-domain:shop.acme.test"],
        ["the closest parent when it has no entry of its own", ["sc-domain:test", "sc-domain:acme.test"], "sc-domain:acme.test"],
    ])("reads for a subdomain %s", async (_name, account, entry) => {
        sites = account;
        await signIn("shop.acme.test");

        expect(sitesRead()).toEqual([entry]);
        expect(container.querySelector("select")).toBeNull();
    });

    it("shows none of the account's other websites when the scanned one is not there", async () => {
        sites = ["sc-domain:other.test", "https://shop.acme.test/"];
        await signIn();

        expect(container.querySelector('[role="alert"]')?.textContent).toContain("acme.test is not in Google Search Console");
        expect(sitesRead()).toEqual([]);
        expect(container.querySelector("select")).toBeNull();
        expect(container.textContent).not.toContain("other.test");
    });

    it("does not treat a www domain entry as covering other subdomains", async () => {
        sites = ["sc-domain:www.acme.test"];
        await signIn("blog.acme.test");

        expect(sitesRead()).toEqual([]);
        expect(container.querySelector('[role="alert"]')?.textContent).toContain("blog.acme.test is not in Google Search Console");
    });

    it("drops the old website's terms once another one is scanned, not while its address is typed", async () => {
        await signIn();
        await typeWebsite("other.test");
        expect(button("Add 0 to keywords")).toBeDefined();

        await press("Scan again");
        expect(button("Add 0 to keywords")).toBeUndefined();
        expect(button("Use search terms from Google")).toBeDefined();
    });

    it("reads the scanned website, not an address typed afterwards and never scanned", async () => {
        sites = ["sc-domain:acme.test", "sc-domain:other.test"];
        await scan();
        await typeWebsite("other.test");
        await press("Use search terms from Google");
        const state = new URL(goTo.mock.calls[0]![0]).searchParams.get("state")!;
        await open(`/setup?state=${state}&code=made-up-code`);

        expect(sitesRead()).toEqual(["sc-domain:acme.test"]);
        expect(container.querySelector<HTMLInputElement>('input[placeholder="yourcompany.com"]')!.value).toBe("other.test");
    });

    it("asks which entry when the scanned website has several", async () => {
        sites = ["https://acme.test/", "https://www.acme.test/", "sc-domain:other.test"];
        const state = await leaveForGoogle();
        await open(`/setup?state=${state}&code=made-up-code`);
        expect(sent).toHaveBeenCalledTimes(1);
        expect(offered()).toEqual(sites.slice(0, 2));

        const select = container.querySelector("select")!;
        await act(async () => { select.value = sites[1]!; select.dispatchEvent(new Event("change", { bubbles: true })); });
        expect(sent).toHaveBeenLastCalledWith({ sealed: "sealed", site: "https://www.acme.test/" });
        expect(button("Add 0 to keywords")).toBeDefined();
    });

    it.each([
        ["an answer to a sign-in this tab did not start", () => "/setup?state=someone-elses&code=made-up-code"],
        ["a cancelled sign-in", (state: string) => `/setup?state=${state}&error=access_denied`],
        ["the Back button", () => "/setup"],
    ])("keeps the scan and connects nothing after %s", async (_name, address) => {
        const state = await leaveForGoogle();
        await open(address(state));

        expect(keywords()).toEqual(SCANNED);
        expect(sent).not.toHaveBeenCalled();
        expect(window.location.search).toBe("");
    });

    it("forgets a sign-in that was given up on", async () => {
        vi.useFakeTimers({ toFake: ["Date"] });
        await leaveForGoogle();
        vi.setSystemTime(Date.now() + 15 * 60 * 1000 + 1);
        await open("/setup");

        expect(container.querySelector("h2")?.textContent).toBe("Launch Brief");
    });

    it.each([
        ["too late", () => vi.setSystemTime(Date.now() + 15 * 60 * 1000 + 1)],
        ["after the saved scan is gone", () => sessionStorage.clear()],
    ])("takes Google's code out of the address when the user comes back %s", async (_name, arrange) => {
        vi.useFakeTimers({ toFake: ["Date"] });
        const state = await leaveForGoogle();
        arrange();
        await open(`/setup?state=${state}&code=made-up-code`);

        expect(window.location.search).toBe("");
        expect(sent).not.toHaveBeenCalled();
    });

    it.each([{ teamId: "team-2" }, { userId: "user-2" }])("restores and connects nothing when the user comes back as %o", async (other) => {
        const state = await leaveForGoogle();
        signedInAs = other;
        await open(`/setup?state=${state}&code=made-up-code`);

        expect(container.querySelector("h2")?.textContent).toBe("Scan Your Website");
        expect(keywords()).toBeUndefined();
        expect(sent).not.toHaveBeenCalled();
        expect(window.location.search).toBe("");
    });

    it("says what went wrong and leaves typing keywords possible", async () => {
        connectFails = true;
        const state = await leaveForGoogle();
        await open(`/setup?state=${state}&code=made-up-code`);

        expect(container.querySelector('[role="alert"]')?.textContent).toBe("Google did not answer as expected.");
        expect(keywords()).toEqual(SCANNED);
        expect(button("Use search terms from Google")).toBeDefined();
    });

    it.each([
        ["no website", () => { sites = []; }, "acme.test is not in Google Search Console"],
        ["no terms", () => { terms = []; }, "has no search terms to show"],
    ])("explains an account with %s", async (_name, arrange, message) => {
        arrange();
        const state = await leaveForGoogle();
        await open(`/setup?state=${state}&code=made-up-code`);

        expect(container.querySelector('[role="alert"]')?.textContent).toContain(message);
    });

    it("shows nothing until Google sign-in is set up on the server", async () => {
        authUrl = null;
        await scan();

        expect(keywords()).toEqual(SCANNED);
        expect(container.textContent).not.toContain("Google Search Console");
    });
});

describe("the keywords box", () => {
    const box = () => [...container.querySelectorAll("label")].find((l) => l.textContent?.startsWith("Keywords to find"))!.querySelector("input")!;
    // One character at a time, each added to what the box shows, as on a keyboard.
    const type = async (text: string) => {
        for (const letter of text) {
            await act(async () => {
                Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box(), box().value + letter);
                box().dispatchEvent(new Event("input", { bubbles: true }));
            });
        }
    };
    const clear = () => act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(box(), "");
        box().dispatchEvent(new Event("input", { bubbles: true }));
    });
    const leave = () => act(async () => box().dispatchEvent(new FocusEvent("focusout", { bubbles: true })));

    it("keeps spaces and commas while typing, and saves the separate keywords", async () => {
        await scan();
        await clear();
        await type("cnc machine, lathe, ");
        expect(box().value).toBe("cnc machine, lathe, ");

        await press("Use search terms from Google");
        const { step15 } = JSON.parse(Object.values({ ...sessionStorage })[0] as string);
        expect(step15.profile.campaign_seed.signal_keywords).toEqual(["cnc machine", "lathe"]);
    });

    it("shows only what is kept once the user leaves the box", async () => {
        await scan();
        await type(", one too many");
        await leave();

        expect(keywords()).toEqual(SCANNED);
    });
});
