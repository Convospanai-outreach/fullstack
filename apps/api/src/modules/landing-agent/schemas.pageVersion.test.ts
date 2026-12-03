import { describe, expect, it } from "vitest";
import { landingEventPayloadSchema, landingLeadPayloadSchema } from "./schemas";

describe("pageVersion in public landing payloads", () => {
    it("keeps a version that fits the database column", () => {
        const parsed = landingEventPayloadSchema.parse({ eventName: "page_view", pageVersion: 3 });
        expect(parsed.pageVersion).toBe(3);
    });

    it("drops a millisecond timestamp sent by already published pages, instead of overflowing the column", () => {
        const event = landingEventPayloadSchema.parse({ eventName: "page_view", pageVersion: 1796223916597 });
        expect(event.pageVersion).toBeUndefined();
        const lead = landingLeadPayloadSchema.parse({ email: "a@example.com", pageVersion: 1796223916597 });
        expect(lead.pageVersion).toBeUndefined();
    });

    it("still accepts a payload with no version", () => {
        expect(landingEventPayloadSchema.parse({ eventName: "page_view" }).pageVersion).toBeUndefined();
    });
});
