import { describe, expect, it } from "vitest";
import { CHANNELS, channelFor } from "./channels";

describe("channelFor", () => {
    it.each([
        ["landing_page", "landing_pages"],
        ["mautic_form", "landing_pages"],
        ["chrome_extension", "linkedin"],
        ["linkedin_extension", "linkedin"],
        ["extension_scrape", "linkedin"],
        ["FACEBOOK_LEADS", "meta_ads"],
        ["instagram", "meta_messages"],
        ["facebook", "meta_messages"],
        ["instagram_comment", "meta_messages"],
        ["facebook_comment", "meta_messages"],
        ["instagram_dm", "meta_messages"],
        ["facebook_dm", "meta_messages"],
        ["netjana", "netjana"],
        ["netjana-intel", "netjana"],
        ["Netjana", "netjana"],
        ["osm", "local_search"],
        ["WHATSAPP_INBOUND", "whatsapp"],
        ["checkout", "checkout"],
        ["csv_import", "imported"],
    ])("puts %s in %s", (source, key) => {
        expect(channelFor(source, false)).toBe(key);
    });

    it("ignores capitals and spaces around the value", () => {
        expect(channelFor(" Landing_Page ", false)).toBe("landing_pages");
        expect(channelFor("facebook_leads", false)).toBe("meta_ads");
    });

    it("puts an unknown source in Other and an empty one in Not recorded", () => {
        expect(channelFor("billboard", false)).toBe("other");
        for (const empty of [null, "", "   "]) expect(channelFor(empty, false)).toBe("not_recorded");
    });

    it("counts an empty source with a CSV import record as Imported, and never overrides a real source", () => {
        expect(channelFor(null, true)).toBe("imported");
        expect(channelFor("", true)).toBe("imported");
        expect(channelFor("landing_page", true)).toBe("landing_pages");
    });

    it("lists each source under one channel only", () => {
        const sources = CHANNELS.flatMap((channel) => channel.sources);
        expect(new Set(sources).size).toBe(sources.length);
    });
});
