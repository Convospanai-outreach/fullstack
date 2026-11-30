import { getEdgeRuntimeAvailability } from "@/lib/edgeRuntime";
import { loadPlatformDisabledFeatures } from "@/lib/hiddenFeatureSwitches";
import {
    DEFAULT_ON_HIDDEN_FEATURES,
    getDefaultEnabledHiddenFeatureKeys,
    HiddenFeatureKey,
    HIDDEN_FEATURES,
    mergeEnabledHiddenFeatureKeys,
    parseEnabledHiddenFeatureKeys,
} from "@/lib/productFlags";

export type ReadinessState = {
    ready: boolean;
    reason: string;
    action: string;
    /** What stands in the way when not ready: a key or connection, or other setup. Unset when it's just off. */
    blocker?: "api_key" | "setup";
};

export async function loadFeatureContext(teamId: string) {
    const { prisma } = await import("@/lib/db");
    const [team, callerCount, agentTaskCount, marketplaceTemplateCount, policy, edgeAvailability, platformDisabled] = await Promise.all([
        prisma.team.findUnique({
            where: { id: teamId },
            select: {
                aiConfig: true,
                enabledFeatures: true,
                whatsappPhoneNumberId: true,
                whatsappAccessTokenEnc: true,
                _count: {
                    select: {
                        campaigns: true,
                        jobs: true,
                        knowledgeBases: true,
                        leads: true,
                        playbooks: true,
                        scrapingJobs: true,
                        workflows: true,
                    },
                },
            },
        }),
        // Callers are either flagged on the user (older setup) or hold the Caller role with an active
        // seat in this team, which is what accepting a "Human callers" invite gives them.
        prisma.user.count({
            where: {
                OR: [
                    { callerTeamId: teamId, isCaller: true },
                    { enterpriseRole: "CALLER", memberships: { some: { teamId, status: "active" } } },
                ],
            },
        }),
        prisma.agentTask.count({
            where: { teamId },
        }),
        prisma.marketplaceTemplate.count(),
        prisma.organizationPolicy.findUnique({
            where: { organizationId: teamId },
            select: {
                productSurface: true,
                allowScraping: true,
            },
        }),
        getEdgeRuntimeAvailability(),
        loadPlatformDisabledFeatures(),
    ]);

    if (!team) {
        throw new Error("Team not found");
    }
    // Same test the API makes before sending (teamHasWaba); the token itself stays out of the context.
    const { whatsappPhoneNumberId, whatsappAccessTokenEnc, ...teamRest } = team;
    const hasWhatsApp = Boolean(whatsappPhoneNumberId && whatsappAccessTokenEnc);

    const aiConfig = (team.aiConfig as Record<string, any> | null) || {};
    const providerConfig = (aiConfig["providers"] as Record<string, any> | undefined) || {};
    const hasAiProvider = Boolean(
        process.env["GEMINI_API_KEY"] ||
        process.env["OPENAI_API_KEY"] ||
        process.env["ANTHROPIC_API_KEY"] ||
        aiConfig["apiKey"] ||
        providerConfig["gemini"]?.apiKey ||
        providerConfig["openai"]?.apiKey ||
        providerConfig["anthropic"]?.apiKey
    );
    const hasHunter = Boolean(process.env["HUNTER_API_KEY"] || process.env["HUNTER_IO_API_KEY"]);
    const hasScraperSecret = Boolean(process.env["SCRAPER_SECRET"]);
    const strictSovereignty = process.env["STRICT_SOVEREIGNTY"]?.trim().toLowerCase() === "true";

    return {
        agentTaskCount,
        callerCount,
        edgeAvailability,
        hasAiProvider,
        hasHunter,
        hasScraperSecret,
        hasWhatsApp,
        marketplaceTemplateCount,
        platformDisabled,
        policy,
        strictSovereignty,
        team: teamRest,
    };
}

export function resolveReadiness(featureKey: HiddenFeatureKey, context: Awaited<ReturnType<typeof loadFeatureContext>>): ReadinessState {
    const counts = context.team._count;

    switch (featureKey) {
        case "agents":
            return context.hasAiProvider
                ? {
                    ready: true,
                    reason: counts.leads > 0 || counts.campaigns > 0
                        ? "AI providers are configured and the team already has live outreach data."
                        : "AI providers are configured. This can be enabled before leads and campaigns are added.",
                    action: "Turn this on when you want to expose the agent workspace.",
                }
                : {
                    ready: false,
                    reason: "No AI provider is configured for this workspace yet.",
                    action: "Add Gemini, OpenAI, or Anthropic credentials first.",
                    blocker: "api_key",
                };
        case "caller":
            return context.callerCount > 0
                ? {
                    ready: true,
                    reason: `${context.callerCount} caller account(s) are assigned to this team.`,
                    action: "Turn this on when the caller workspace is ready to use.",
                }
                : {
                    ready: false,
                    reason: "No caller accounts are assigned to this team yet.",
                    action: "Assign at least one caller user before exposing this area.",
                    blocker: "setup",
                };
        case "command-center":
            return counts.campaigns > 0 || counts.jobs > 0
                ? {
                    ready: true,
                    reason: "This team already has campaign or job activity to supervise.",
                    action: "Turn this on when operators need the command center.",
                }
                : {
                    ready: false,
                    reason: "There are no campaigns or jobs yet, so the command center would be mostly empty.",
                    action: "Create a campaign or run jobs first.",
                };
        case "csv-ingestion":
            return {
                ready: true,
                reason: "CSV ingestion does not need extra runtime data before exposure.",
                action: "Turn this on whenever bulk import should be available.",
            };
        case "edge":
            return context.edgeAvailability.configured
                ? {
                    ready: true,
                    reason: context.edgeAvailability.message,
                    action: "Turn this on when you want to expose edge controls.",
                }
                : {
                    ready: false,
                    reason: "No edge runtime endpoint is configured.",
                    action: "Configure EDGE_NODE_URL or EDGE_NODE_URI first.",
                    blocker: "setup",
                };
        case "hunter-email-finder":
            return context.hasHunter
                ? {
                    ready: true,
                    reason: "Hunter credentials are configured.",
                    action: "Turn this on when email finding should be visible in the app.",
                }
                : {
                    ready: false,
                    reason: "Hunter credentials are not configured.",
                    action: "Add HUNTER_API_KEY or HUNTER_IO_API_KEY first.",
                    blocker: "api_key",
                };
        case "jobs":
            return counts.jobs > 0
                ? {
                    ready: true,
                    reason: `${counts.jobs} job(s) already exist for this team.`,
                    action: "Turn this on when you want direct job visibility.",
                }
                : {
                    ready: false,
                    reason: "No queued or historical jobs exist yet.",
                    action: "Run a campaign or background workflow first.",
                };
        case "knowledge":
            return counts.knowledgeBases > 0
                ? {
                    ready: true,
                    reason: `${counts.knowledgeBases} knowledge base item(s) already exist.`,
                    action: "Turn this on when knowledge workflows should be visible.",
                }
                : {
                    ready: false,
                    reason: "No knowledge base content has been created yet.",
                    action: "Upload or create at least one knowledge base first.",
                };
        case "linkedin-runner":
            // The Chrome extension signs in with per-user sync tokens and needs no server setting,
            // so a LinkedIn execution path is always available.
            return {
                ready: true,
                reason: "A LinkedIn execution path is configured through the extension or browser node.",
                action: "Turn this on when LinkedIn automation should be exposed.",
            };
        case "marketplace":
            return context.marketplaceTemplateCount > 0
                ? {
                    ready: true,
                    reason: `${context.marketplaceTemplateCount} marketplace template(s) are available.`,
                    action: "Turn this on when installs should be discoverable.",
                }
                : {
                    ready: false,
                    reason: "No marketplace templates are seeded yet.",
                    action: "Seed marketplace templates before exposing this section.",
                };
        case "playbooks":
            return counts.playbooks > 0
                ? {
                    ready: true,
                    reason: `${counts.playbooks} playbook(s) are already available for this team.`,
                    action: "Turn this on when the team should manage playbooks directly.",
                }
                : {
                    ready: false,
                    reason: "There are no playbooks yet.",
                    action: "Create or seed at least one playbook first.",
                };
        case "runtime":
            return context.policy?.productSurface === "runtime" || context.edgeAvailability.configured
                ? {
                    ready: true,
                    reason: context.policy?.productSurface === "runtime"
                        ? "This workspace is already marked for the runtime product surface."
                        : "An edge/runtime endpoint is configured for this workspace.",
                    action: "Turn this on when runtime controls should be visible.",
                }
                : {
                    ready: false,
                    reason: "This workspace is still running in the outreach surface without runtime binding.",
                    action: "Switch the product surface to runtime or configure edge runtime first.",
                    blocker: "setup",
                };
        case "scraper-bridge":
            return context.hasScraperSecret || counts.scrapingJobs > 0
                ? {
                    ready: true,
                    reason: counts.scrapingJobs > 0
                        ? `${counts.scrapingJobs} scraping job(s) already exist for this team.`
                        : "Scraper ingress secrets are configured.",
                    action: "Turn this on when scraper operations should be visible.",
                }
                : {
                    ready: false,
                    reason: "No scraper secret or scrape activity exists yet.",
                    action: "Configure SCRAPER_SECRET or run scraper ingestion first.",
                    blocker: "setup",
                };
        case "sovereign":
            return context.strictSovereignty || context.edgeAvailability.configured
                ? {
                    ready: true,
                    reason: context.strictSovereignty
                        ? "Strict sovereignty mode is enabled."
                        : "Edge runtime is configured for sovereignty-sensitive routing.",
                    action: "Turn this on when sovereignty controls should be exposed.",
                }
                : {
                    ready: false,
                    reason: "No strict sovereignty mode or edge runtime is configured yet.",
                    action: "Set STRICT_SOVEREIGNTY=true or configure edge runtime first.",
                    blocker: "setup",
                };
        case "studio":
            return context.hasAiProvider
                ? {
                    ready: true,
                    reason: "AI providers are configured, so studio generation can run.",
                    action: "Turn this on when prompt and draft tooling should be available.",
                }
                : {
                    ready: false,
                    reason: "Studio should stay hidden until an AI provider is configured.",
                    action: "Add Gemini, OpenAI, or Anthropic credentials first.",
                    blocker: "api_key",
                };
        case "workflows":
            return counts.workflows > 0
                ? {
                    ready: true,
                    reason: `${counts.workflows} workflow(s) already exist for this team.`,
                    action: "Turn this on when operators should manage workflow runs.",
                }
                : {
                    ready: false,
                    reason: "There are no saved workflows yet.",
                    action: "Create or import at least one workflow first.",
                };
        case "whatsapp":
            return context.hasWhatsApp
                ? {
                    ready: true,
                    reason: "A WhatsApp Business number is connected.",
                    action: "Turn this on when WhatsApp steps should be available.",
                }
                : {
                    ready: false,
                    reason: "No WhatsApp Business number is connected yet.",
                    action: "Connect your WhatsApp Business number in setup.",
                    blocker: "api_key",
                };
        case "creator-funnel":
            // Never on by default: a team opts in explicitly while this is being built.
            return {
                ready: false,
                reason: "Early access. Off until your team turns it on.",
                action: "Turn this on to try the creator funnel as it's built.",
            };
        default:
            return {
                ready: false,
                reason: "This feature does not have a readiness rule yet.",
                action: "Review before exposing it.",
            };
    }
}

/**
 * The per-team enabled hidden-feature set, resolved from an already-loaded context.
 * - `team.enabledFeatures` is a JSON string[] -> that explicit choice (validated).
 * - `team.enabledFeatures` is null -> the team never customized, so the defaults
 *   are the outreach/automation surfaces (DEFAULT_ON_HIDDEN_FEATURES) plus every
 *   feature whose backend is configured/ready.
 * The env override (NEXT_PUBLIC_ENABLED_HIDDEN_FEATURES) is always unioned in.
 */
export function resolveEnabledFeatureKeysFromContext(
    context: Awaited<ReturnType<typeof loadFeatureContext>>
): Set<HiddenFeatureKey> {
    const stored = context.team.enabledFeatures;
    const envDefaults = getDefaultEnabledHiddenFeatureKeys();

    const enabled = Array.isArray(stored)
        ? mergeEnabledHiddenFeatureKeys(envDefaults, parseEnabledHiddenFeatureKeys(stored.map((value) => String(value)).join(",")))
        : mergeEnabledHiddenFeatureKeys(
              envDefaults,
              DEFAULT_ON_HIDDEN_FEATURES,
              Object.values(HIDDEN_FEATURES)
                  .filter((feature) => resolveReadiness(feature.key, context).ready)
                  .map((feature) => feature.key)
          );

    // Superadmin platform switches win over the team's own choice.
    for (const key of context.platformDisabled) enabled.delete(key);
    return enabled;
}

export async function resolveEnabledFeatureKeys(teamId: string): Promise<Set<HiddenFeatureKey>> {
    const context = await loadFeatureContext(teamId);
    return resolveEnabledFeatureKeysFromContext(context);
}
