// Tells a team, in plain terms, whether their domain's DNS already points at our landing-pages host.
// The resolver is injected so the logic is testable without a network.

export type DnsState = "points_here" | "unconfirmed" | "elsewhere" | "missing" | "unknown";

export interface DnsResolver {
    resolveCname(host: string): Promise<string[]>;
    resolve4(host: string): Promise<string[]>;
}

export interface DnsCheckResult {
    state: DnsState;
    /** What the domain points at today (CNAME targets, or addresses when there is no CNAME). */
    found: string[];
}

const norm = (host: string) => host.trim().toLowerCase().replace(/\.$/, "");

// A lookup that finds nothing throws ENODATA/ENOTFOUND; any other code means the lookup itself failed.
const NO_RECORD = new Set(["ENODATA", "ENOTFOUND", "NODATA", "NXDOMAIN"]);

async function lookup(fn: () => Promise<string[]>): Promise<{ records: string[]; failed: boolean }> {
    try {
        return { records: await fn(), failed: false };
    } catch (error) {
        const code = (error as { code?: string }).code;
        return { records: [], failed: !code || !NO_RECORD.has(code) };
    }
}

export async function checkDomainDns(domain: string, target: string, resolver: DnsResolver): Promise<DnsCheckResult> {
    const wanted = norm(target);
    const cname = await lookup(() => resolver.resolveCname(domain));
    const cnames = cname.records.map(norm);
    if (cnames.includes(wanted)) return { state: "points_here", found: cnames };
    if (cnames.length > 0) return { state: "elsewhere", found: cnames };

    // No CNAME: a root domain on a provider that flattens CNAMEs answers with plain addresses.
    // Our landing host sits behind Cloudflare, whose addresses are shared with every other site on
    // Cloudflare, so matching addresses cannot prove the domain points at us. Say so, and leave the
    // decision to Cloudflare's own verification (the domain's status).
    const addresses = await lookup(() => resolver.resolve4(domain));
    if (addresses.records.length > 0) {
        const ours = await lookup(() => resolver.resolve4(wanted));
        if (ours.records.some((ip) => addresses.records.includes(ip))) return { state: "unconfirmed", found: addresses.records };
        return { state: "elsewhere", found: addresses.records };
    }
    if (cname.failed || addresses.failed) return { state: "unknown", found: [] };
    return { state: "missing", found: [] };
}
