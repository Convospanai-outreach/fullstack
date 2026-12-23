import http from "node:http";
import https from "node:https";
import net from "node:net";
import dns from "node:dns";

/**
 * Outbound requests to a customer-supplied URL (webhooks). The address is
 * checked inside the connection's own DNS lookup, so the address that is
 * checked is the address that is connected to (a separate check-then-fetch can
 * be beaten by a DNS answer that changes in between). Same code as
 * apps/api/src/lib/safePublicFetch.ts; keep the two in step.
 */

const BLOCKED = new net.BlockList();
for (const [net_, bits] of [
    ["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8],
    ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.168.0.0", 16],
    ["198.18.0.0", 15], ["224.0.0.0", 4], ["240.0.0.0", 4],
] as const) BLOCKED.addSubnet(net_, bits, "ipv4");
for (const [net_, bits] of [["::", 128], ["::1", 128], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8]] as const) {
    BLOCKED.addSubnet(net_, bits, "ipv6");
}

export function isBlockedAddress(address: string): boolean {
    // ::ffff:10.0.0.1 is an IPv4 address written in IPv6 form; judge it as IPv4.
    const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address);
    if (mapped) return BLOCKED.check(mapped[1], "ipv4");
    const family = net.isIP(address);
    if (family === 0) return true;
    return BLOCKED.check(address, family === 6 ? "ipv6" : "ipv4");
}

export class UnsafeUrlError extends Error {}

export const guardedLookup: typeof dns.lookup = ((hostname: string, options: any, callback: any) => {
    dns.lookup(hostname, { ...options, all: true }, (err, addresses: any) => {
        if (err) return callback(err);
        const list = addresses as dns.LookupAddress[];
        if (list.length === 0 || list.some((a) => isBlockedAddress(a.address))) {
            return callback(new UnsafeUrlError("That address is not a public website"));
        }
        if (options?.all) return callback(null, list);
        callback(null, list[0].address, list[0].family);
    });
}) as any;

export interface GuardedResponse {
    status: number;
    headers: http.IncomingHttpHeaders;
    body: string;
    /** The body was longer than maxBytes and was cut off. */
    truncated: boolean;
}

/**
 * One http(s) request whose address is checked inside the connection's own DNS
 * lookup (see guardedLookup), for callers that must POST or accept any port.
 * Redirects are never followed: the caller sees the status and Location and
 * decides. The body is read up to maxBytes.
 */
export function guardedRequest(
    rawUrl: string,
    opts: { method?: string; headers?: http.OutgoingHttpHeaders; body?: string; signal?: AbortSignal; maxBytes?: number } = {},
): Promise<GuardedResponse> {
    const { method = "GET", headers, body, signal, maxBytes = 1_000_000 } = opts;
    return new Promise((resolve, reject) => {
        let url: URL;
        try {
            url = new URL(rawUrl);
        } catch {
            return reject(new UnsafeUrlError("That is not a valid web address"));
        }
        if (url.protocol !== "http:" && url.protocol !== "https:") return reject(new UnsafeUrlError("Only http and https addresses are allowed"));
        // A literal IP never reaches the lookup hook, so check it here.
        const host = url.hostname.replace(/^\[|\]$/g, "");
        if (net.isIP(host) && isBlockedAddress(host)) return reject(new UnsafeUrlError("That address is not a public website"));

        const lib = url.protocol === "https:" ? https : http;
        const sent = body === undefined ? headers : { ...headers, "Content-Length": Buffer.byteLength(body) };
        const req = lib.request(url, { method, headers: sent, lookup: guardedLookup, signal }, (res) => {
            const chunks: Buffer[] = [];
            let total = 0;
            const finish = (truncated: boolean) =>
                resolve({ status: res.statusCode ?? 0, headers: res.headers, body: Buffer.concat(chunks).toString("utf8"), truncated });
            // A redirect's body is never used; answer as soon as the headers arrive.
            if (res.statusCode && res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
                res.destroy();
                return finish(false);
            }
            res.on("data", (chunk: Buffer) => {
                total += chunk.length;
                if (total > maxBytes) {
                    chunks.push(chunk.subarray(0, chunk.length - (total - maxBytes)));
                    res.destroy();
                    return finish(true);
                }
                chunks.push(chunk);
            });
            res.on("end", () => finish(false));
            res.on("error", reject);
        });
        req.on("error", reject);
        req.end(body);
    });
}
