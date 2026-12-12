import { beforeEach, describe, expect, it, vi } from "vitest";
import crypto from "crypto";

const FBL_SECRET = "test-fbl-secret";

const { mockLead, mockSuppressionEntry, mockEnrollment, mockRun, mockTask } = vi.hoisted(() => ({
  mockLead: { findUnique: vi.fn(), findMany: vi.fn(), updateMany: vi.fn() },
  mockEnrollment: { updateMany: vi.fn() },
  mockRun: { updateMany: vi.fn() },
  mockTask: { updateMany: vi.fn() },
  mockSuppressionEntry: { upsert: vi.fn() },
}));

vi.mock("@/lib/db", () => ({
  prisma: { lead: mockLead, suppressionEntry: mockSuppressionEntry, sequenceEnrollment: mockEnrollment, sequenceStepRun: mockRun, task: mockTask },
}));

import { POST } from "@/app/api/integrations/fbl/complaint/route";

function signedRequest(body: any, { badSecret = false, headers = true }: { badSecret?: boolean; headers?: boolean } = {}) {
  const rawBody = JSON.stringify(body);
  const timestamp = String(Date.now());
  const expectedSecret = crypto.createHmac("sha256", FBL_SECRET).update(`${rawBody}.${timestamp}`).digest("hex");
  const secret = badSecret ? "0".repeat(64) : expectedSecret;

  return new Request("http://localhost/api/integrations/fbl/complaint", {
    method: "POST",
    headers: headers ? { "X-FBL-Secret": secret, "X-FBL-Timestamp": timestamp } : {},
    body: rawBody,
  }) as any;
}

describe("FBL Complaint Ingestion Handler & Idempotency", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    process.env["FBL_WEBHOOK_SECRET"] = FBL_SECRET;
    mockLead.findUnique.mockResolvedValue(null);
    mockLead.updateMany.mockResolvedValue({ count: 0 });
    mockSuppressionEntry.upsert.mockResolvedValue({});
    mockLead.findMany.mockResolvedValue([]);
  });

  it("rejects a request with no signature headers before touching the database", async () => {
    const req = signedRequest({}, { headers: false });
    const res = await POST(req);
    expect(res.status).toBe(401);
    expect(mockLead.findUnique).not.toHaveBeenCalled();
    expect(mockSuppressionEntry.upsert).not.toHaveBeenCalled();
  });

  it("rejects a request with an invalid signature", async () => {
    const req = signedRequest({ feedbackId: "camp_123:lead_456:team_789:craftmyfunnel" }, { badSecret: true });
    const res = await POST(req);
    expect(res.status).toBe(401);
    expect(mockSuppressionEntry.upsert).not.toHaveBeenCalled();
  });

  it("returns 503 when FBL_WEBHOOK_SECRET is not configured, never falling back to unauthenticated", async () => {
    delete process.env["FBL_WEBHOOK_SECRET"];
    const req = signedRequest({ recipientEmail: "x@example.com" });
    const res = await POST(req);
    expect(res.status).toBe(503);
    expect(mockSuppressionEntry.upsert).not.toHaveBeenCalled();
  });

  it("rejects a correctly-signed request missing Feedback-ID and email", async () => {
    const req = signedRequest({});
    const res = await POST(req);
    expect(res.status).toBe(400);
    const data = await res.json();
    expect(data.error).toContain("Missing Feedback-ID");
  });

  it("processes a correctly-signed complaint, suppresses the lead, and never echoes email/teamId back", async () => {
    const req = signedRequest({
      feedbackId: "camp_123:lead_456:team_789:craftmyfunnel",
      recipientEmail: "complaint@example.com",
    });

    const res = await POST(req);

    expect(res.status).toBe(200);
    const data = await res.json();
    expect(data).toEqual({ success: true, processed: true });
    expect(mockSuppressionEntry.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { teamId_email: { teamId: "team_789", email: "complaint@example.com" } },
      })
    );
    // Matched whatever the case the address was saved in.
    expect(mockLead.updateMany).toHaveBeenCalledWith({
      where: { teamId: "team_789", email: { equals: "complaint@example.com", mode: "insensitive" } },
      data: { status: "OPT_OUT" },
    });
  });

  it("ends the sequences of every record of that address and closes their waiting tasks", async () => {
    mockLead.findMany.mockResolvedValue([{ id: "lead_456" }, { id: "lead_999" }]);

    const res = await POST(signedRequest({ feedbackId: "camp_123:lead_456:team_789:craftmyfunnel", recipientEmail: "complaint@example.com" }));

    expect(res.status).toBe(200);
    const scope = { teamId: "team_789", leadId: { in: ["lead_456", "lead_999"] } };
    expect(mockLead.findMany.mock.calls[0]![0].where).toEqual({ teamId: "team_789", email: { equals: "complaint@example.com", mode: "insensitive" } });
    expect(mockEnrollment.updateMany.mock.calls[0]![0].where).toMatchObject(scope);
    expect(mockRun.updateMany.mock.calls[0]![0].where.status.in).toContain("AWAITING_MANUAL_REVIEW");
    expect(mockTask.updateMany).toHaveBeenCalledWith({ where: { ...scope, sequenceStepRunId: { not: null }, status: "TODO" }, data: { status: "DONE" } });
  });
});
