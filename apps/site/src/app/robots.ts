import type { MetadataRoute } from "next";

/**
 * Crawler policy (owner decision 2026-11-29): AI systems may read and cite the site, not train on it.
 * Content Signals preferences (https://contentsignals.org/ - IETF draft-romm-aipref-contentsignals).
 */
export const CONTENT_SIGNAL = "search=yes, ai-input=yes, ai-train=no";

/** Crawlers that fetch pages for search results or to answer a user's question with a citation. */
export const AI_SEARCH_CRAWLERS = [
    "OAI-SearchBot",
    "ChatGPT-User",
    "PerplexityBot",
    "Perplexity-User",
    "Claude-SearchBot",
    "Claude-User",
    "Googlebot",
    "Google-GeminiNotebook",
    "Bingbot",
    "YouBot",
    "DuckAssistBot",
    "MistralAI-User",
    "iAsk-Bot",
    "LinkedInBot",
    "facebookexternalhit",
];

/** Crawlers whose purpose is collecting training data for AI models; blocked from the whole site. */
export const AI_TRAINING_CRAWLERS = [
    "GPTBot",
    "ClaudeBot",
    "Claude-Web",
    "anthropic-ai",
    "Google-Extended",
    "GoogleOther",
    "Google-CloudVertexBot",
    "Applebot-Extended",
    "CCBot",
    "cohere-ai",
    "cohere-training-data-crawler",
    "Meta-ExternalAgent",
    "Bytespider",
    "Amazonbot",
    "Diffbot",
    "AI2Bot",
];

const PRIVATE_PATHS = ["/admin", "/dashboard", "/settings", "/api"];

const PUBLIC_PATHS = [
    "/",
    "/blog",
    "/pricing",
    "/products",
    "/industries",
    "/regions",
    "/faq",
    "/docs",
    "/vs",
    "/about",
    "/contact",
    "/security",
    "/privacy",
    "/terms",
    "/google-api-disclosure",
    "/data-deletion",
    "/help",
    "/support",
    "/locations",
    "/llms.txt",
    "/llms-full.txt",
];

function getBaseUrl() {
    return (process.env["NEXT_PUBLIC_SITE_URL"] || "https://craftmyfunnel.live").replace(/\/$/, "");
}

const lines = (prefix: string, values: string[]) => values.map((value) => `${prefix}: ${value}`).join("\n");

export function getRobotsTxt(): string {
    const baseUrl = getBaseUrl();
    return `# https://contentsignals.org/ - IETF draft-romm-aipref-contentsignals
# AI systems may read and cite this site; they may not use it for training.
User-Agent: *
Allow: /
${lines("Disallow", PRIVATE_PATHS)}
Content-Signal: ${CONTENT_SIGNAL}

${lines("User-Agent", AI_SEARCH_CRAWLERS)}
${lines("Allow", PUBLIC_PATHS)}
${lines("Disallow", PRIVATE_PATHS)}
Content-Signal: ${CONTENT_SIGNAL}

${lines("User-Agent", AI_TRAINING_CRAWLERS)}
Disallow: /

Sitemap: ${baseUrl}/sitemap.xml
`;
}

export default function robots(): MetadataRoute.Robots {
    const baseUrl = getBaseUrl();

    return {
        rules: [
            { userAgent: "*", allow: "/", disallow: PRIVATE_PATHS },
            { userAgent: AI_SEARCH_CRAWLERS, allow: PUBLIC_PATHS, disallow: PRIVATE_PATHS },
            { userAgent: AI_TRAINING_CRAWLERS, disallow: "/" },
        ],
        sitemap: `${baseUrl}/sitemap.xml`,
    };
}
