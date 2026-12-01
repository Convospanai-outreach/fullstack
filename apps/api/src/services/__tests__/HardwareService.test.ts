import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockPrisma = {
    edgeNode: { findUnique: vi.fn() },
};

vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));
vi.mock("@/lib/logger", () => ({ logger: { info: vi.fn(), error: vi.fn(), warn: vi.fn() } }));

const originalFetch = global.fetch;

describe("HardwareService multi-tenant routing", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        vi.resetModules();
        global.fetch = vi.fn();
    });

    afterEach(() => {
        global.fetch = originalFetch;
    });

    it("falls back to the global edge endpoint when no teamId is given (e.g. boot-time verification)", async () => {
        (global.fetch as any).mockResolvedValue({ ok: true, json: async () => ({ status: "ONLINE", hardware_id: "sig" }) });

        const { HardwareService } = await import("../HardwareService");
        await HardwareService.verifyHardwareIdentity();

        expect(mockPrisma.edgeNode.findUnique).not.toHaveBeenCalled();
        expect((global.fetch as any).mock.calls[0][0]).toBe("http://localhost:8000/health");
    });
});
