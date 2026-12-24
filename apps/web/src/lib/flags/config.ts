export enum CapabilityLayer {
    CORE = "CORE",
    GOVERNED_AI = "GOVERNED_AI",
    ADVANCED_OPS = "ADVANCED_OPS",
    EXPERIMENTAL = "EXPERIMENTAL"
}

export enum ProductMode {
    ENTERPRISE_CORE = "ENTERPRISE_CORE",
    GROWTH = "GROWTH",
    ALL_FEATURES = "ALL_FEATURES"
}

export interface FeatureDefinition {
    key: string;
    description: string;
    layer: CapabilityLayer;
    defaultValue: boolean;
}

export const FEATURE_DEFINITIONS: Record<string, FeatureDefinition> = {
    // Core: Basic functionality
    "email_sequences": {
        key: "email_sequences",
        description: "Standard email sequencing",
        layer: CapabilityLayer.CORE,
        defaultValue: true
    },

    // Governed AI: AI features that are safe and governed
    "ai_drafting": {
        key: "ai_drafting",
        description: "AI Draft Generation with human review",
        layer: CapabilityLayer.GOVERNED_AI,
        defaultValue: true
    },

    // Advanced Ops: More powerful, potentially riskier or complex features
    "linkedin_automation": {
        key: "linkedin_automation",
        description: "Automated LinkedIn actions",
        layer: CapabilityLayer.ADVANCED_OPS,
        defaultValue: true
    },

    // Experimental: Cutting edge, potentially unstable
    "autonomous_agents": {
        key: "autonomous_agents",
        description: "Fully autonomous agent loops",
        layer: CapabilityLayer.EXPERIMENTAL,
        defaultValue: false
    },

    "whatsapp_outbound": {
        key: "whatsapp_outbound",
        description: "Outbound WhatsApp messaging",
        layer: CapabilityLayer.ADVANCED_OPS,
        defaultValue: false
    },

    // Platform-wide switch, read directly (not per product mode): creator funnel posting to
    // LinkedIn company pages. Turn on only after LinkedIn approves the Community Management API app.
    "linkedin_pages": {
        key: "linkedin_pages",
        description: "LinkedIn company pages (needs LinkedIn's Community Management API approval)",
        layer: CapabilityLayer.ADVANCED_OPS,
        defaultValue: false
    },

    // Platform-wide switch, read directly: lead discovery from OpenStreetMap. Turn on only once
    // OVERPASS_URL points at our own or a paid Overpass server and the ODbL review is done.
    "osm_discovery": {
        key: "osm_discovery",
        description: "Discover local businesses from OpenStreetMap (needs OVERPASS_URL and the ODbL review)",
        layer: CapabilityLayer.ADVANCED_OPS,
        defaultValue: false
    },

    // Platform-wide switch, read directly: partner referral links (/r/<code>) and crediting new
    // workspaces to them. Partners and links are managed in Superadmin.
    "partner_referrals": {
        key: "partner_referrals",
        description: "Partner referral links: record clicks and credit new workspaces to the partner",
        layer: CapabilityLayer.ADVANCED_OPS,
        defaultValue: false
    },
    // Platform-wide switch, read directly: signal-to-follow-up metrics (docs/product/METRICS.md).
    "moat_metrics": {
        key: "moat_metrics",
        description: "Signal metrics card: time to approved follow-up and share of leads traced to a signal",
        layer: CapabilityLayer.ADVANCED_OPS,
        defaultValue: false
    },
    // Platform-wide switch, read directly: the weekly Growth Pulse page (docs/product/METRICS.md).
    "growth_pulse": {
        key: "growth_pulse",
        description: "Growth Pulse page: what changed this week, where leads are lost and what to do next",
        layer: CapabilityLayer.ADVANCED_OPS,
        defaultValue: false
    },
    // Platform-wide switch, read directly: plans priced per seat (Razorpay in India, Dodo elsewhere)
    // and invites checked against the seats a team has paid for.
    "per_seat_billing": {
        key: "per_seat_billing",
        description: "Per-seat plans: seat counts at checkout, Dodo checkout outside India, invites limited to paid seats",
        layer: CapabilityLayer.ADVANCED_OPS,
        defaultValue: false
    }
};
