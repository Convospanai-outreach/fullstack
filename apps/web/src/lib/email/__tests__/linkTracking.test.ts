import { describe, it, expect, vi, beforeEach } from "vitest";

const { create } = vi.hoisted(() => ({ create: vi.fn(async () => ({})) }));
vi.mock("@/lib/db", () => ({ prisma: { trackedLink: { create } } }));

import { decodeHrefEntities, rewriteLinksForTracking } from "../linkTracking";

describe("decodeHrefEntities", () => {
  it("turns HTML entities back into the URL's own characters, &amp; last", () => {
    expect(decodeHrefEntities("https://x.test/?a=1&amp;b=2")).toBe("https://x.test/?a=1&b=2");
    expect(decodeHrefEntities("https://x.test/?q=&quot;a&quot;&#39;")).toBe("https://x.test/?q=\"a\"'");
    expect(decodeHrefEntities("https://x.test/?a=&amp;lt;")).toBe("https://x.test/?a=&lt;");
  });
});

describe("rewriteLinksForTracking", () => {
  beforeEach(() => vi.clearAllMocks());

  it("stores the real destination for an href written with &amp;", async () => {
    const html = '<p><a href="https://cal.test/book?utm_source=email&amp;utm_medium=seq">Book</a> <a href="mailto:a@b.test">m</a></p>';
    const out = await rewriteLinksForTracking(html, { teamId: "t1", emailId: "e1" });
    expect(create).toHaveBeenCalledTimes(1);
    expect((create.mock.calls[0] as any)[0].data.destinationUrl).toBe("https://cal.test/book?utm_source=email&utm_medium=seq");
    expect(out).toContain("/api/track/click/");
    expect(out).toContain("mailto:a@b.test");
  });
});
