import { describe, expect, it } from "vitest";
import { checkDomainDns, type DnsResolver } from "./domainDnsCheck";

const noData = Object.assign(new Error("none"), { code: "ENODATA" });
const timeout = Object.assign(new Error("timeout"), { code: "ETIMEOUT" });

function resolver(cname: string[] | Error, a: Record<string, string[]> = {}): DnsResolver {
    return {
        resolveCname: () => (cname instanceof Error ? Promise.reject(cname) : Promise.resolve(cname)),
        resolve4: (host) => (a[host] ? Promise.resolve(a[host]) : Promise.reject(cname instanceof Error && cname === timeout ? timeout : noData)),
    };
}

describe("checkDomainDns", () => {
    it("is connected when the CNAME is our host, ignoring case and a trailing dot", async () => {
        const r = await checkDomainDns("go.example.com", "pages.craftmyfunnel.live", resolver(["Pages.CraftMyFunnel.live."]));
        expect(r.state).toBe("points_here");
    });

    it("says where it points when the CNAME is somewhere else", async () => {
        const r = await checkDomainDns("go.example.com", "pages.craftmyfunnel.live", resolver(["other.host.net"]));
        expect(r).toEqual({ state: "elsewhere", found: ["other.host.net"] });
    });

    it("does not call a root domain correct just because it shares Cloudflare addresses with our host", async () => {
        const r = await checkDomainDns("example.com", "pages.craftmyfunnel.live", resolver(noData, { "example.com": ["104.1.1.1"], "pages.craftmyfunnel.live": ["104.1.1.1", "104.1.1.2"] }));
        expect(r.state).toBe("unconfirmed");
    });

    it("reports addresses that are not ours as pointing elsewhere", async () => {
        const r = await checkDomainDns("example.com", "pages.craftmyfunnel.live", resolver(noData, { "example.com": ["203.0.113.5"], "pages.craftmyfunnel.live": ["104.1.1.1"] }));
        expect(r).toEqual({ state: "elsewhere", found: ["203.0.113.5"] });
    });

    it("is missing when the domain has no record at all", async () => {
        const r = await checkDomainDns("go.example.com", "pages.craftmyfunnel.live", resolver(noData));
        expect(r).toEqual({ state: "missing", found: [] });
    });

    it("is unknown, not missing, when the lookup itself fails", async () => {
        const r = await checkDomainDns("go.example.com", "pages.craftmyfunnel.live", resolver(timeout));
        expect(r.state).toBe("unknown");
    });
});
