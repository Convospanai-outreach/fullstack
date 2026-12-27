import { getBrowserApiBase } from "./browserBase";

// The header, menus and journey bar used to send ten requests on every page load, and the web server is small
// enough that they queued for seconds. The first time each one is asked for while the page loads, its answer now
// comes from two shared requests: /api/frame (this app) and /api/proxy/frame (the API). Every later call, such as
// a refresh, and any address the shared answer does not have, is a normal request.
const PAGE_LOAD_MS = 10_000;

type Parts = Record<string, { status: number; body: unknown } | undefined>;
const loads = new Map<string, { at: number; parts: Promise<Parts> }>();
const asked = new Set<string>();

async function load(base: string): Promise<Parts> {
    try {
        const res = await fetch(`${base}/frame`, { cache: "no-store" });
        return res.ok ? await res.json() : {};
    } catch {
        return {};
    }
}

export async function frameFetch(url: string, init?: RequestInit): Promise<Response> {
    if (asked.has(url)) return fetch(url, init);
    asked.add(url);

    const base = url.startsWith(`${getBrowserApiBase()}/`) ? getBrowserApiBase() : "/api";
    let shared = loads.get(base);
    if (!shared) loads.set(base, (shared = { at: Date.now(), parts: load(base) }));
    if (Date.now() - shared.at > PAGE_LOAD_MS) return fetch(url, init);

    const part = (await shared.parts)[url.slice(base.length + 1)];
    return part ? new Response(JSON.stringify(part.body), { status: part.status }) : fetch(url, init);
}
