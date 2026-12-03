import { describe, expect, it } from "vitest";
import { dnsMessage } from "./DomainDnsStatus";

describe("dnsMessage", () => {
    it("waits while the first check is running", () => {
        expect(dnsMessage(null, "go.example.com", "pages.x.live").tone).toBe("wait");
    });

    it("tells the team it is correct once the DNS points here", () => {
        const m = dnsMessage({ state: "points_here", found: [] }, "go.example.com", "pages.x.live");
        expect(m.tone).toBe("ok");
        expect(m.text).toContain("certificate");
    });

    it("does not claim success when only shared addresses match", () => {
        const m = dnsMessage({ state: "unconfirmed", found: ["104.1.1.1"] }, "example.com", "pages.x.live");
        expect(m.tone).toBe("wait");
        expect(m.text).not.toContain("is correct");
    });

    it("names the wrong target and what to change it to", () => {
        const m = dnsMessage({ state: "elsewhere", found: ["old.host.net"] }, "go.example.com", "pages.x.live");
        expect(m.tone).toBe("fix");
        expect(m.text).toContain("old.host.net");
        expect(m.text).toContain("pages.x.live");
    });

    it("is patient, not alarming, when no record shows yet", () => {
        expect(dnsMessage({ state: "missing", found: [] }, "go.example.com", "pages.x.live").tone).toBe("wait");
        expect(dnsMessage({ state: "unknown", found: [] }, "go.example.com", "pages.x.live").tone).toBe("wait");
    });
});
