import crypto from "node:crypto";
import http from "node:http";
import https from "node:https";
import net from "node:net";
import { prisma } from "@/lib/db";
import { getEdgeNodeStatusSnapshot } from "@/lib/edgeRuntime";
import { guardedLookup, isBlockedAddress } from "@/lib/safePublicFetch";
import { decryptCredential, encryptCredential, type EncryptedCredential } from "@/lib/security/credentialVault";

// A customer's own edge node. Their text goes to this node or is not sent: never to another team's node, and never to
// the server-wide EDGE_NODE_URI. Each node has its own key; the server-wide EDGE_API_KEY is never sent to one.
export interface TeamEdgeNode {
    baseUrl: string;
    apiKey: string;
}

export class EdgeNodeUnavailableError extends Error {}

const MAX_RESPONSE_BYTES = 5_000_000;
const LOCAL_LAN = new net.BlockList();
LOCAL_LAN.addSubnet("10.0.0.0", 8, "ipv4");
LOCAL_LAN.addSubnet("172.16.0.0", 12, "ipv4");
LOCAL_LAN.addSubnet("192.168.0.0", 16, "ipv4");

function isLocalTestEndpoint(url: URL): boolean {
    const host = url.hostname;
    return process.env.NODE_ENV !== "production"
        && url.protocol === "http:"
        && net.isIP(host) === 4
        && LOCAL_LAN.check(host, "ipv4")
        && process.env.EDGE_LOCAL_TEST_URL?.replace(/\/+$/, "") === url.href.replace(/\/+$/, "");
}

/** The node's address as given by the customer. It must be reachable from our servers without exposing the text on the way. */
export function parseEdgeEndpoint(raw: string): string {
    let url: URL;
    try {
        url = new URL(raw);
    } catch {
        throw new EdgeNodeUnavailableError("The endpoint is not a valid address");
    }
    if (url.username || url.password || url.search || url.hash) throw new EdgeNodeUnavailableError("The endpoint must be a plain address");
    const localTest = isLocalTestEndpoint(url);
    if (url.protocol !== "https:" && !localTest) throw new EdgeNodeUnavailableError("The endpoint must start with https://");
    const host = url.hostname.replace(/^\[|\]$/g, "");
    // A name is checked when we connect (guardedLookup); a literal IP never reaches that, so check it here.
    if (!localTest && (host === "localhost" || (net.isIP(host) && isBlockedAddress(host)))) {
        throw new EdgeNodeUnavailableError("The endpoint must be a public address, such as a tunnel to your node. Addresses on your own network cannot be reached from our servers");
    }
    return url.href.replace(/\/+$/, "");
}

export async function createEdgeNodeKey() {
    const apiKey = crypto.randomBytes(32).toString("hex");
    return { apiKey, encrypted: await encryptCredential(apiKey) };
}

/** Null when the team has no node (never connected, or revoked). Throws when it has one that cannot be used. */
export async function getTeamEdgeNode(teamId: string): Promise<TeamEdgeNode | null> {
    const node = await prisma.edgeNode.findUnique({ where: { teamId } });
    if (!node || node.revokedAt || node.status === "REVOKED") return null;
    if (!getEdgeNodeStatusSnapshot(node).online) throw new EdgeNodeUnavailableError("The edge node is offline");
    const apiKey = await decryptCredential(node.apiKeyEncrypted as EncryptedCredential | null);
    if (!node.ipAddress || !apiKey) throw new EdgeNodeUnavailableError("The edge node is not fully set up");
    return { baseUrl: parseEdgeEndpoint(node.ipAddress), apiKey };
}

/** Calls the node and returns its JSON. Redirects are not followed, and every address is checked as it is connected to. */
export function callEdgeNode(node: TeamEdgeNode, path: string, options: { body?: unknown; timeoutMs: number }): Promise<any> {
    const payload = options.body === undefined ? undefined : JSON.stringify(options.body);
    const endpoint = parseEdgeEndpoint(node.baseUrl);
    const localTest = isLocalTestEndpoint(new URL(endpoint));
    return new Promise((resolve, reject) => {
        const transport = localTest ? http : https;
        const req = transport.request(`${endpoint}${path}`, {
            method: payload === undefined ? "GET" : "POST",
            lookup: localTest ? undefined : guardedLookup,
            signal: AbortSignal.timeout(options.timeoutMs),
            headers: {
                "x-api-key": node.apiKey,
                ...(payload === undefined ? {} : { "Content-Type": "application/json", "Content-Length": Buffer.byteLength(payload) }),
            },
        }, (res) => {
            if (res.statusCode !== 200) {
                res.resume();
                return reject(new EdgeNodeUnavailableError(`The edge node answered HTTP ${res.statusCode}`));
            }
            const chunks: Buffer[] = [];
            let total = 0;
            res.on("data", (chunk: Buffer) => {
                total += chunk.length;
                if (total > MAX_RESPONSE_BYTES) {
                    res.destroy();
                    return reject(new EdgeNodeUnavailableError("The edge node's answer is too large"));
                }
                chunks.push(chunk);
            });
            res.on("end", () => {
                try {
                    resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
                } catch {
                    reject(new EdgeNodeUnavailableError("The edge node's answer is not valid"));
                }
            });
            res.on("error", reject);
        });
        req.on("error", reject);
        req.end(payload);
    });
}
