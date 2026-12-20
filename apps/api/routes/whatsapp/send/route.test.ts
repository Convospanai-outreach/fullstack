import { describe, expect, it, vi, beforeEach } from "vitest";
import { NextRequest } from "next/server";
import { POST, GET } from "./route";

vi.mock("@/modules/inbox/replySubsequenceService", () => ({ onLeadHumanAction: vi.fn().mockResolvedValue(undefined) }));
vi.mock("@/lib/auth", () => ({
    getCurrentContextFromRequest: vi.fn(),
}));

vi.mock("@/lib/db", () => ({
    prisma: {
        lead: { findFirst: vi.fn() },
        teamMember: { findFirst: vi.fn() },
    },
}));

vi.mock("@/lib/flags/guard", () => ({
    withFeatureGuard: vi.fn(async (_key: string, _ctx: unknown, handler: () => Promise<unknown>) => handler()),
}));

vi.mock("@/modules/whatsapp/ConsentService", () => ({
    ConsentService: {
        validateConsent: vi.fn().mockResolvedValue({ hasConsent: true }),
        getConsentHistory: vi.fn().mockResolvedValue([]),
    },
}));

vi.mock("@/modules/whatsapp/TemplateGuard", () => ({
    TemplateGuard: {
        validateMessage: vi.fn().mockResolvedValue({ isValid: true }),
        recordMessageSent: vi.fn().mockResolvedValue(undefined),
    },
}));

vi.mock("@/services/WhatsAppService", () => ({
    WhatsAppService: {
        sendMessage: vi.fn().mockResolvedValue({ providerMessageId: "wamid.OUT" }),
    },
}));

vi.mock("@/modules/whatsapp/wabaCredentials", () => ({
    getTeamWabaConfig: vi.fn(),
}));

vi.mock("@/modules/governance/messageApproval", () => ({
    whatsAppApprovalRequired: vi.fn().mockResolvedValue(false),
    holdWhatsAppSend: vi.fn(),
}));

vi.mock("@/lib/logger", () => ({
    logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() },
}));

import { getCurrentContextFromRequest } from "@/lib/auth";
import { prisma } from "@/lib/db";
import { WhatsAppService } from "@/services/WhatsAppService";
import { TemplateGuard } from "@/modules/whatsapp/TemplateGuard";
import { getTeamWabaConfig } from "@/modules/whatsapp/wabaCredentials";
import { holdWhatsAppSend, whatsAppApprovalRequired } from "@/modules/governance/messageApproval";

function postRequest(body: unknown) {
    return new NextRequest("http://localhost:3001/api/whatsapp/send", {
        method: "POST",
        body: JSON.stringify(body),
    });
}

function getRequest(leadId: string) {
    return new NextRequest(`http://localhost:3001/api/whatsapp/send?leadId=${leadId}`);
}

describe("POST /api/whatsapp/send", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        (getCurrentContextFromRequest as any).mockResolvedValue({ userId: "user-1", teamId: "team-a" });
        (prisma.teamMember.findFirst as any).mockResolvedValue({ role: "member" });
        (getTeamWabaConfig as any).mockResolvedValue({ phoneNumberId: "pn-a", accessToken: "tok-a" });
    });

    it("holds the message for approval, without sending, when the team reviews WhatsApp sends", async () => {
        (prisma.lead.findFirst as any).mockResolvedValue({ teamId: "team-a", phone: "+911", status: "NEW" });
        (whatsAppApprovalRequired as any).mockResolvedValueOnce(true);
        (holdWhatsAppSend as any).mockResolvedValueOnce({ send: false, held: "approval", approvalId: "appr-1" });

        const response = await POST(postRequest({ leadId: "lead-1", message: "hi" }));

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ success: true, status: "pending_approval", approvalId: "appr-1" });
        expect(holdWhatsAppSend).toHaveBeenCalledWith(expect.objectContaining({ teamId: "team-a", leadId: "lead-1", message: "hi" }));
        expect(WhatsAppService.sendMessage).not.toHaveBeenCalled();
    });

    it("does not report the message as sent when approval cannot be requested", async () => {
        (prisma.lead.findFirst as any).mockResolvedValue({ teamId: "team-a", phone: "+911", status: "NEW" });
        (whatsAppApprovalRequired as any).mockResolvedValueOnce(true);
        (holdWhatsAppSend as any).mockResolvedValueOnce({ send: false, held: "needs_attention" });

        const response = await POST(postRequest({ leadId: "lead-1", message: "hi" }));

        expect(response.status).toBe(500);
        expect(WhatsAppService.sendMessage).not.toHaveBeenCalled();
    });

    it("refuses a viewer", async () => {
        (prisma.teamMember.findFirst as any).mockResolvedValue({ role: "viewer" });

        const response = await POST(postRequest({ leadId: "lead-1", message: "hi" }));

        expect(response.status).toBe(403);
        expect(WhatsAppService.sendMessage).not.toHaveBeenCalled();
    });

    it("refuses to send to a lead that doesn't belong to the caller's team", async () => {
        (prisma.lead.findFirst as any).mockResolvedValue(null);

        const response = await POST(postRequest({ leadId: "lead-from-team-b", message: "hi" }));

        expect(prisma.lead.findFirst).toHaveBeenCalledWith({
            where: { id: "lead-from-team-b", teamId: "team-a" },
            select: { teamId: true, phone: true, status: true },
        });
        expect(response.status).toBe(404);
    });

    it("returns 409 WABA_NOT_CONNECTED when the team has no WhatsApp configured, without sending", async () => {
        (prisma.lead.findFirst as any).mockResolvedValue({ teamId: "team-a", phone: "+15551234567" });
        (getTeamWabaConfig as any).mockResolvedValue(null);

        const response = await POST(postRequest({ leadId: "lead-1", message: "hi" }));
        const json = await response.json();

        expect(response.status).toBe(409);
        expect(json.code).toBe("WABA_NOT_CONNECTED");
        expect(WhatsAppService.sendMessage).not.toHaveBeenCalled();
    });

    it("sends using the team's own WABA credentials, not the global account (F-10)", async () => {
        (prisma.lead.findFirst as any).mockResolvedValue({ teamId: "team-a", phone: "+15551234567" });

        const response = await POST(postRequest({ leadId: "lead-1", message: "hi" }));

        expect(response.status).toBe(200);
        expect(getTeamWabaConfig).toHaveBeenCalledWith("team-a");
        expect(WhatsAppService.sendMessage).toHaveBeenCalledWith(
            "lead-1",
            "hi",
            false,
            "+15551234567",
            { phoneNumberId: "pn-a", accessToken: "tok-a" },
        );
        // Meta's message id is stored so the delivery receipt can find the row.
        expect(TemplateGuard.recordMessageSent).toHaveBeenCalledWith("lead-1", "hi", false, "wamid.OUT");
    });

    it.each(["DNC", "do_not_contact", "OPT_OUT", "UNSUBSCRIBED"])("refuses a lead marked %s even with consent on file", async (status) => {
        (prisma.lead.findFirst as any).mockResolvedValue({ teamId: "team-a", phone: "+15551234567", status });

        const response = await POST(postRequest({ leadId: "lead-1", message: "hi" }));

        expect(response.status).toBe(409);
        expect((await response.json()).code).toBe("LEAD_DO_NOT_CONTACT");
        expect(WhatsAppService.sendMessage).not.toHaveBeenCalled();
    });

    it.each(["BOUNCED", "STOPPED"])("still sends to a consented lead whose email status is %s", async (status) => {
        (prisma.lead.findFirst as any).mockResolvedValue({ teamId: "team-a", phone: "+15551234567", status });

        const response = await POST(postRequest({ leadId: "lead-1", message: "hi" }));

        expect(response.status).toBe(200);
        expect(WhatsAppService.sendMessage).toHaveBeenCalledTimes(1);
    });
});

describe("GET /api/whatsapp/send", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        (getCurrentContextFromRequest as any).mockResolvedValue({ userId: "user-1", teamId: "team-a" });
    });

    it("refuses to return consent history for a lead in another team", async () => {
        (prisma.lead.findFirst as any).mockResolvedValue(null);

        const response = await GET(getRequest("lead-from-team-b"));

        expect(prisma.lead.findFirst).toHaveBeenCalledWith({
            where: { id: "lead-from-team-b", teamId: "team-a" },
            select: { id: true, status: true },
        });
        expect(response.status).toBe(404);
    });

    it("returns consent history for a lead in the caller's own team", async () => {
        (prisma.lead.findFirst as any).mockResolvedValue({ id: "lead-1" });

        const response = await GET(getRequest("lead-1"));

        expect(response.status).toBe(200);
        expect((await response.json()).canMessage).toBe(true);
    });

    it("says a do-not-contact lead can't be messaged", async () => {
        (prisma.lead.findFirst as any).mockResolvedValue({ id: "lead-1", status: "DNC" });

        const json = await (await GET(getRequest("lead-1"))).json();

        expect(json).toMatchObject({ canMessage: false, reason: "This lead is marked do not contact." });
    });
});
