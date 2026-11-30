import { renderToStaticMarkup } from "react-dom/server";
import { SWRConfig } from "swr";
import { describe, expect, it } from "vitest";
import { HomeOverview } from "@/components/dashboard/HomeOverview";

const render = (channels: unknown[], features: unknown[] = []) =>
    renderToStaticMarkup(
        <SWRConfig
            value={{
                fallback: { "/api/dashboard/overview": { channels, record: [] }, "/api/settings/hidden-features": { features } },
                provider: () => new Map(),
            }}
        >
            <HomeOverview />
        </SWRConfig>,
    );

describe("Home: calls card", () => {
    it("shows logged calls and conversations with the share of calls that became one", () => {
        const html = render([{ channel: "email", sent: 10, replies: 2 }, { channel: "call", sent: 4, replies: 1 }]);
        expect(html).toContain("Logged calls");
        expect(html).toContain("Conversations");
        expect(html).toContain(">1<");
        expect(html).toContain("25%");
    });

    it("says nothing is logged yet and links to the next step", () => {
        const html = render([{ channel: "email", sent: 10, replies: 2 }, { channel: "call", sent: 0, replies: 0 }]);
        expect(html).toContain("No calls logged yet");
        expect(html).toContain('href="/leads"');
    });
});

describe("Home: LinkedIn card", () => {
    it("shows replies logged and the reply rate, labelled as logged by hand", () => {
        const html = render([{ channel: "linkedin", sent: 8, replies: 2 }]);
        expect(html).toContain("LinkedIn (logged by hand)");
        expect(html).toContain(">2<");
        expect(html).toContain("25%");
        expect(html).not.toContain("Not tracked yet");
    });
});

describe("Home: channel whose feature is off", () => {
    it("stays on the page, greyed, with why and a link to set it up", () => {
        const html = render(
            [{ channel: "whatsapp", sent: 0, replies: 0 }],
            [{ key: "whatsapp", built: true, enabled: false, readinessReason: "No WhatsApp Business number is connected yet.", blocker: "api_key" }],
        );
        expect(html).toContain("WhatsApp");
        expect(html).toContain("Needs API key");
        expect(html).toContain("No WhatsApp Business number is connected yet.");
        expect(html).toContain('href="/settings/features?feature=whatsapp"');
        expect(html).toContain(">Set up<");
    });

    it("offers Turn on when the feature is simply off", () => {
        const html = render([{ channel: "call", sent: 0, replies: 0 }], [{ key: "caller", built: true, enabled: false }]);
        expect(html).toContain(">Turn on<");
        expect(html).not.toContain("No calls logged yet");
    });

    it("still shows activity already logged while the feature is off", () => {
        const html = render([{ channel: "call", sent: 4, replies: 1 }], [{ key: "caller", built: true, enabled: false }]);
        expect(html).toContain("Off");
        expect(html).toContain("25%");
    });

    it("hides the section when there are no channels (no workspace yet)", () => {
        expect(render([])).toBe("");
    });

    it("offers no link when the feature is switched off for every workspace", () => {
        const html = render([{ channel: "call", sent: 0, replies: 0 }], [{ key: "caller", built: true, enabled: false, disabledByPlatform: true }]);
        expect(html).toContain("Unavailable");
        expect(html).not.toContain("/settings/features");
    });
});
