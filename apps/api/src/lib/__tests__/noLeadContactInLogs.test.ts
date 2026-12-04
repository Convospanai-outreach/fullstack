import { beforeEach, describe, expect, it, vi } from "vitest";

// Lead contact details (phone, name) must not reach application logs; the lead id is enough to find the lead.

vi.mock("axios", () => ({ default: { post: vi.fn() } }));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import axios from "axios";
import { logger } from "@/lib/logger";
import { WhatsAppService } from "@/services/WhatsAppService";
import { HunterService } from "@/modules/hunter-email-finder/service/hunterService";

const PHONE = "+919812345678";
const logged = () => JSON.stringify([(logger.info as any).mock.calls, (logger.warn as any).mock.calls, (logger.error as any).mock.calls]);
const credentials = { phoneNumberId: "pn-1", accessToken: "token" };

describe("lead contact details stay out of logs", () => {
    beforeEach(() => vi.clearAllMocks());

    it("a WhatsApp send logs the lead id, not the phone number", async () => {
        (axios.post as any).mockResolvedValue({});
        await WhatsAppService.sendMessage("lead-1", "hello", false, PHONE, credentials);
        expect(logged()).toContain("lead-1");
        expect(logged()).not.toContain(PHONE);
    });

    it("a failed WhatsApp send logs the lead id, not the phone number", async () => {
        (axios.post as any).mockRejectedValue(new Error("bad request"));
        await expect(WhatsAppService.sendMessage("lead-1", "hello", false, PHONE, credentials)).rejects.toThrow("bad request");
        expect(logged()).toContain("lead-1");
        expect(logged()).not.toContain(PHONE);
    });

    it("a failed Hunter lookup logs the lead id, not the person's name", async () => {
        vi.spyOn(HunterService, "findEmail").mockRejectedValue(new Error("quota"));
        await HunterService.prototype.bulkFindEmails.call(new HunterService(), [{ fullName: "Jane Doe", domain: "example.com", leadId: "lead-1" }]);
        expect(logged()).toContain("lead-1");
        expect(logged()).not.toContain("Jane Doe");
    });
});
