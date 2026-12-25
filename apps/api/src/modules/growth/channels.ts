// Which channel a lead came from. Lead.source is free text written differently by each importer, so it is grouped when
// reading; saved rows are not changed. This is the only copy of the map (docs/product/METRICS.md).

export const CHANNELS = [
    { key: "landing_pages", label: "Landing pages", sources: ["landing_page", "mautic_form"] },
    { key: "linkedin", label: "LinkedIn and browser extension", sources: ["chrome_extension", "linkedin_extension", "extension_scrape"] },
    { key: "meta_ads", label: "Facebook and Instagram ads", sources: ["facebook_leads"] },
    {
        key: "meta_messages",
        label: "Instagram and Facebook messages",
        sources: ["instagram", "facebook", "instagram_comment", "facebook_comment", "instagram_dm", "facebook_dm"],
    },
    { key: "netjana", label: "NetJana", sources: ["netjana", "netjana-intel"] },
    { key: "local_search", label: "Local business search", sources: ["osm"] },
    { key: "whatsapp", label: "WhatsApp", sources: ["whatsapp_inbound"] },
    { key: "checkout", label: "Checkout", sources: ["checkout"] },
    { key: "imported", label: "Imported", sources: ["csv_import"] },
    { key: "other", label: "Other", sources: [] },
    { key: "not_recorded", label: "Not recorded", sources: [] },
] as const satisfies ReadonlyArray<{ key: string; label: string; sources: readonly string[] }>;

export type ChannelKey = (typeof CHANNELS)[number]["key"];

const CHANNEL_BY_SOURCE = new Map<string, ChannelKey>(CHANNELS.flatMap(({ key, sources }) => sources.map((source) => [source, key] as const)));

/**
 * `csvImported`: the lead has a LeadDataSource row from a CSV import. The importer leaves Lead.source empty for rows with
 * an email, because "csv_import" also marks a lead as waiting for an email lookup.
 */
export function channelFor(source: string | null, csvImported: boolean): ChannelKey {
    const value = source?.trim().toLowerCase();
    if (!value) return csvImported ? "imported" : "not_recorded";
    return CHANNEL_BY_SOURCE.get(value) ?? "other";
}
