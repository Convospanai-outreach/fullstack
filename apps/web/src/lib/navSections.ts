import { PRODUCT_FLAGS, type HiddenFeatureKey } from "@/lib/productFlags";

// One home per concept: each sidebar entry is a section, and its pages render as tabs
// (SectionTabs) instead of separate sidebar entries. Routes stay where they are.
// Tabs for features that are off stay visible, greyed out with the reason (lib/featureLock.ts).

export interface NavLink {
    label: string;
    href: string;
    /** Path prefix that marks this link active, when it differs from href. */
    match?: string;
    /** Only shown once this HIDDEN_FEATURES key is built and enabled for the workspace. */
    feature?: HiddenFeatureKey;
    /** Left out of the menus, not greyed out, unless this platform switch is on. */
    platformSwitch?: keyof PlatformSwitches;
}

/** Platform switches the menus follow. They come with GET /api/settings/hidden-features. */
export type PlatformSwitches = { growthPulse?: boolean };

export interface NavSection {
    key: string;
    label: string;
    /** Position in the funnel (Find 1 to Convert 4); unset for sections outside it. */
    step?: number;
    tabs: NavLink[];
}

export const NAV_SECTIONS: NavSection[] = [
    { key: "home", label: "Home", tabs: [{ label: "Home", href: "/dashboard" }] },
    // The funnel, in the order a lead moves through it.
    {
        key: "find",
        label: "Find",
        step: 1,
        tabs: [
            { label: "People", href: "/leads" },
            { label: "Accounts", href: "/accounts" },
            { label: "Ideal customer", href: "/icp-builder" },
            { label: "Buyer signals", href: "/intel" },
            { label: "Find emails", href: "/hunter-email-finder", feature: "hunter-email-finder" },
            { label: "CSV import", href: "/csv-ingestion", feature: "csv-ingestion" },
        ],
    },
    {
        key: "engage",
        label: "Engage",
        step: 2,
        tabs: [
            { label: "Sequences", href: "/campaigns" },
            { label: "LinkedIn", href: "/linkedin-runner", feature: "linkedin-runner" },
            { label: "WhatsApp", href: "/whatsapp", feature: "whatsapp" },
            { label: "Calling", href: "/caller", feature: "caller" },
        ],
    },
    {
        key: "respond",
        label: "Respond",
        step: 3,
        tabs: [
            { label: "Inbox", href: "/inbox" },
            { label: "Approvals", href: "/approvals" },
        ],
    },
    {
        key: "convert",
        label: "Convert",
        step: 4,
        tabs: [
            { label: "Pipeline", href: "/pipeline" },
            { label: "Calendar", href: "/calendar" },
        ],
    },
    {
        key: "create",
        label: "Create",
        tabs: [
            { label: "Templates", href: "/templates" },
            { label: "Landing pages", href: "/landing-agent" },
            { label: "Studio", href: "/studio", feature: "studio" },
            { label: "Content calendar", href: "/content/calendar", feature: "creator-funnel" },
            { label: "Launch plans", href: "/content/plans", feature: "creator-funnel" },
            { label: "Instagram funnel", href: "/content/instagram-funnel", feature: "creator-funnel" },
        ],
    },
    {
        key: "automate",
        label: "Automate",
        tabs: [
            { label: "Automations", href: "/automations" },
            { label: "Workflows", href: "/workflows", feature: "workflows" },
            { label: "AI agents", href: "/agents/swarm", match: "/agents", feature: "agents" },
            { label: "Agent runs", href: "/command-center", feature: "command-center" },
            { label: "Playbooks", href: "/playbooks", feature: "playbooks" },
            { label: "Knowledge", href: "/knowledge", feature: "knowledge" },
        ],
    },
    {
        key: "measure",
        label: "Measure",
        tabs: [
            { label: "Growth Pulse", href: "/analytics/pulse", platformSwitch: "growthPulse" },
            { label: "ROI", href: "/analytics/roi" },
            { label: "Channels", href: "/analytics/channels" },
            { label: "Products", href: "/analytics/products" },
            { label: "Journey", href: "/analytics/journey" },
            { label: "Content ROI", href: "/analytics/content", feature: "creator-funnel" },
            { label: "AI", href: "/analytics/ai" },
        ],
    },
];

export interface SettingsGroup {
    label: string;
    links: NavLink[];
}

export const SETTINGS_GROUPS: SettingsGroup[] = [
    {
        label: "Workspace",
        links: [
            { label: "General", href: "/settings/general" },
            { label: "Branding", href: "/settings/branding" },
            { label: "AI agent", href: "/settings/agent" },
            { label: "Features", href: "/settings/features" },
            { label: "Domain health", href: "/settings/domain-health" },
            { label: "Domain warm-up", href: "/settings/warmup" },
            { label: "Replies & Follow-ups", href: "/settings/replies" },
        ],
    },
    {
        label: "Mailboxes & Integrations",
        links: [
            { label: "Mailboxes", href: "/settings/mailboxes" },
            { label: "Do-not-contact list", href: "/settings/suppressions" },
            { label: "Custom properties", href: "/settings/custom-properties" },
            { label: "Social accounts", href: "/settings/social", feature: "creator-funnel" },
            ...(PRODUCT_FLAGS.emailFirstBeta ? [] : [{ label: "CRM sync", href: "/settings/crm" }]),
            { label: "Webhooks", href: "/settings/webhooks" },
            { label: "Personality insights", href: "/settings/crystal-knows" },
            { label: "API docs", href: "/docs/api" },
            { label: "Agent connections", href: "/mcp/connect" },
        ],
    },
    {
        label: "Trust",
        links: [
            { label: "Trust overview", href: "/governance" },
            { label: "Workspace policies", href: "/settings/governance" },
            { label: "Guardrails", href: "/settings/guardrails" },
            { label: "API keys", href: "/settings/keys" },
            { label: "Audit log", href: "/settings/audit" },
            { label: "Access control", href: "/governance/access" },
            { label: "Single sign-on", href: "/settings/sso" },
        ],
    },
    {
        // System and beta tools that aren't steps of the funnel.
        label: "Labs",
        links: [
            { label: "All labs tools", href: "/tools" },
            { label: "Background jobs", href: "/jobs", feature: "jobs" },
            { label: "Edge node", href: "/edge", feature: "edge" },
            { label: "Runtime", href: "/runtime", feature: "runtime" },
            { label: "Sovereign mode", href: "/sovereign", feature: "sovereign" },
            { label: "Scraper bridge", href: "/scraper-bridge", feature: "scraper-bridge" },
            { label: "Marketplace", href: "/marketplace", feature: "marketplace" },
        ],
    },
    {
        label: "Team & Billing",
        links: [
            { label: "Team", href: "/settings/team" },
            { label: "Billing", href: "/billing" },
            { label: "Usage", href: "/settings/budgeting" },
            { label: "Payments", href: "/settings/payments" },
        ],
    },
    {
        label: "Personal",
        links: [
            { label: "Profile", href: "/profile" },
            { label: "Notifications", href: "/settings/notifications" },
        ],
    },
];

/** Paths that belong to the Settings entry at the bottom of the sidebar. */
export const SETTINGS_PREFIXES = ["/settings", "/governance", "/billing", "/profile"];

export function matchesPath(prefix: string, pathname: string): boolean {
    return pathname === prefix || pathname.startsWith(`${prefix}/`);
}

export function isLinkActive(link: NavLink, pathname: string): boolean {
    return matchesPath(link.match ?? link.href, pathname);
}

/** The section's tabs, without those whose platform switch is off or not known yet. */
export function visibleTabs(section: NavSection, switches: PlatformSwitches | undefined): NavLink[] {
    return section.tabs.filter((tab) => !tab.platformSwitch || switches?.[tab.platformSwitch] === true);
}

export function sectionForPath(pathname: string): NavSection | undefined {
    return NAV_SECTIONS.find((section) => section.tabs.some((tab) => isLinkActive(tab, pathname)));
}
