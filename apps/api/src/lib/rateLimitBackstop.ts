import type { FastifyRequest } from "fastify";
import type { FastifyRateLimitStore, RateLimitPluginOptions } from "@fastify/rate-limit";
import { checkRateLimit } from "./rateLimit";

/**
 * Global @fastify/rate-limit backstop (OPEN-274), registered in server.ts ahead
 * of every route. It runs in onRequest, before nextAdapter's per-route tiers and
 * before any token or signature check, so it also bounds unauthenticated traffic
 * to gated routes, which 401s before any tier is consulted.
 *
 * Keyed on the verified user, not the IP. Signed-in traffic reaches this API
 * through apps/web's /api/proxy on Render, so it arrives from Render's shared
 * outbound IPs (and, while TRUST_PROXY is off, from Caddy's own address). An IP
 * key would put every user in one bucket. Requests with no verified identity
 * fall back to the IP.
 *
 * The budget matches the AUTHENTICATED tier. It counts a key's requests across
 * all routes, so an admin's total is capped here too, below the ADMIN tier's
 * 5000/min.
 */
export const RATE_LIMIT_BACKSTOP = {
    max: 1000,
    timeWindowMs: 60_000,
} as const;

/**
 * The plugin's counters, shared by every api process while Redis is up (roadmap
 * 3.1 / I-07). It counts with checkRateLimit, the Redis script and in-memory
 * fallback the per-route tiers already use, so while Redis is unset, not yet
 * connected, switched off or erroring, each process counts on its own, as the
 * plugin's default store did. The plugin's own Redis store would instead let
 * every request through or fail each one with a 500.
 *
 * A route with its own config.rateLimit (the MCP routes) gets a child store with
 * its own counters, as with the default store. continueExceeding and
 * exponentialBackoff are not supported.
 */
class SharedRateLimitStore implements FastifyRateLimitStore {
    namespace = "backstop";

    // The plugin always passes timeWindow and max; its type declaration omits them.
    incr(
        key: string,
        callback: (error: Error | null, result?: { current: number; ttl: number }) => void,
        timeWindow?: number,
        max?: number,
    ) {
        checkRateLimit(key, { windowMs: timeWindow!, maxRequests: max! }, this.namespace).then(
            ({ allowed, remaining, resetTime }) =>
                callback(null, { current: allowed ? max! - remaining : max! + 1, ttl: Math.max(0, resetTime - Date.now()) }),
            (error) => callback(error),
        );
    }

    // Receives the route's merged rate-limit options, not the RouteOptions its type declares.
    child(routeOptions: object) {
        const { method, url } = (routeOptions as { routeInfo?: { method?: string | string[]; url?: string } }).routeInfo ?? {};
        const store = new SharedRateLimitStore();
        store.namespace = `${this.namespace}:${[method].flat().join(",")} ${url}`;
        return store;
    }
}

export function rateLimitBackstopOptions(
    verifiedUserId: (request: FastifyRequest) => Promise<string | undefined>,
): RateLimitPluginOptions {
    return {
        global: true,
        max: RATE_LIMIT_BACKSTOP.max,
        timeWindow: RATE_LIMIT_BACKSTOP.timeWindowMs,
        store: SharedRateLimitStore,
        keyGenerator: async (request) => {
            const userId = await verifiedUserId(request);
            return userId ? `user:${userId}` : `ip:${request.ip}`;
        },
        // Same switch that turns off nextAdapter's per-route tiers.
        allowList: () => process.env.NODE_ENV === "test" || process.env.DISABLE_RATE_LIMIT === "true",
    };
}
