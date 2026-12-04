// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ConsentBanner } from "../../src/components/analytics/ConsentBanner";

// Google Analytics and PostHog must not load, or contact their servers, until the visitor clicks Accept.

const POSTHOG = { key: "phc_test", host: "https://us.i.posthog.com" };
let container: HTMLDivElement;
let root: Root;
let init: ReturnType<typeof vi.fn>;

// The PostHog snippet in the layout defines window.posthog with only `init`; calling init is what fetches posthog-js.
function installPostHogStub() {
    init = vi.fn(function (this: Record<string, unknown>) {
        this["capture"] = vi.fn();
        this["opt_in_capturing"] = vi.fn();
        this["opt_out_capturing"] = vi.fn();
    });
    (window as any).posthog = { init, __SV: 1 };
}
const gaScripts = () => [...document.querySelectorAll("script")].filter((s) => s.src && new URL(s.src).hostname === "www.googletagmanager.com");
const button = (name: string) => [...container.querySelectorAll("button")].find((b) => b.textContent === name)!;
const show = (props: Record<string, unknown> = { posthogKey: POSTHOG.key, posthogHost: POSTHOG.host }) =>
    act(() => root.render(<ConsentBanner measurementId="G-TEST" {...props} />));

beforeEach(() => {
    // Node 26 ships its own unconfigured localStorage global that hides jsdom's, so use an in-memory one.
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, value: string) => void store.set(key, value),
    });
    document.head.querySelectorAll("script").forEach((s) => s.remove());
    delete (window as any).gtag;
    installPostHogStub();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
});
afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.unstubAllGlobals();
});

describe("consent banner and trackers", () => {
    it("loads nothing before a choice", () => {
        show();
        expect(container.textContent).toContain("Accept");
        expect(init).not.toHaveBeenCalled();
        expect(gaScripts()).toHaveLength(0);
    });

    it("loads nothing after Reject, and remembers the choice", () => {
        show();
        act(() => button("Reject").click());
        expect(init).not.toHaveBeenCalled();
        expect(gaScripts()).toHaveLength(0);
        expect(window.localStorage.getItem("cmf_analytics_consent")).toBe("denied");
    });

    it("starts PostHog and Google Analytics after Accept", () => {
        show();
        act(() => button("Accept").click());
        expect(init).toHaveBeenCalledTimes(1);
        expect(init.mock.calls[0]![0]).toBe("phc_test");
        expect(init.mock.calls[0]![1]).toMatchObject({ api_host: "https://us.i.posthog.com" });
        expect((window as any).posthog.opt_in_capturing).toHaveBeenCalled();
        expect(gaScripts()).toHaveLength(1);
    });

    it("starts them on a later visit when the visitor accepted before", () => {
        window.localStorage.setItem("cmf_analytics_consent", "granted");
        show();
        expect(init).toHaveBeenCalledTimes(1);
        expect(gaScripts()).toHaveLength(1);
    });

    it("lets the visitor withdraw: PostHog stops capturing", () => {
        show();
        act(() => button("Accept").click());
        act(() => button("Cookie settings").click());
        act(() => button("Reject").click());
        expect((window as any).posthog.opt_out_capturing).toHaveBeenCalled();
        expect(window.localStorage.getItem("cmf_analytics_consent")).toBe("denied");
    });

    it("does nothing for PostHog when no key is configured", () => {
        show({});
        act(() => button("Accept").click());
        expect(init).not.toHaveBeenCalled();
        expect(gaScripts()).toHaveLength(1);
    });
});
