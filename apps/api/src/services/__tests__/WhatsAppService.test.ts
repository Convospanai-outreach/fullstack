import { beforeEach, describe, expect, it, vi } from "vitest";

const { post } = vi.hoisted(() => ({ post: vi.fn() }));
vi.mock("axios", () => ({ default: { post } }));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));

import { WhatsAppService } from "../WhatsAppService";

const credentials = { phoneNumberId: "pn-1", accessToken: "token-1" };

describe("WhatsAppService.sendMessage", () => {
    beforeEach(() => vi.clearAllMocks());

    it("resolves with Meta's message id so the delivery receipt can find the stored row", async () => {
        post.mockResolvedValue({ data: { messaging_product: "whatsapp", messages: [{ id: "wamid.HBgL" }] } });

        const sent = await WhatsAppService.sendMessage("lead-1", "Hi", false, "+919876543210", credentials);

        expect(sent).toEqual({ providerMessageId: "wamid.HBgL" });
        expect(post).toHaveBeenCalledWith(
            expect.stringContaining("/pn-1/messages"),
            { messaging_product: "whatsapp", to: "+919876543210", type: "text", text: { body: "Hi" } },
            expect.objectContaining({ headers: expect.objectContaining({ Authorization: "Bearer token-1" }) }),
        );
    });

    it("still counts as sent when the response has no message id", async () => {
        post.mockResolvedValue({ data: {} });

        await expect(WhatsAppService.sendMessage("lead-1", "Hi", false, "+919876543210", credentials)).resolves.toEqual({ providerMessageId: null });
    });

    it("throws when the send fails, so callers don't record a message that never went out", async () => {
        post.mockRejectedValue({ message: "boom", response: { data: { error: { message: "Recipient not in allowed list" } } } });

        await expect(WhatsAppService.sendMessage("lead-1", "Hi", false, "+919876543210", credentials)).rejects.toThrow("Recipient not in allowed list");
    });
});
