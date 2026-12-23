import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { PROCESSED_LEAD_STATUSES } from "./campaignLeadStatus";

const read = (rel: string) => readFileSync(join(process.cwd(), "src", rel), "utf8");

describe("PROCESSED_LEAD_STATUSES", () => {
  it("includes the status the sender actually writes, and those of older drafts", () => {
    expect(read("workers/handlers/email-sending-worker.ts")).toContain('status: "OUTREACH_SENT"');
    expect(PROCESSED_LEAD_STATUSES).toEqual(expect.arrayContaining(["DRAFT_READY", "OUTREACH_SENT", "REPLIED"]));
  });

  it("includes what the API worker writes once an email went out or was opened, else a started campaign stays at 0%", () => {
    expect(PROCESSED_LEAD_STATUSES).toEqual(expect.arrayContaining(["CONTACTED", "ENGAGED"]));
  });

  it("is the list the campaign progress count uses", () => {
    expect(read("app/(dashboard)/campaigns/page.tsx")).toContain("status: { in: PROCESSED_LEAD_STATUSES }");
  });
});
