import { afterEach, describe, expect, it, vi } from "vitest";
import { HunterService } from "./hunterService";

afterEach(() => {
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
});

describe("HunterService.find", () => {
    it("treats a refused key as an error, not as nothing found", async () => {
        vi.stubEnv("HUNTER_API_KEY", "revoked");
        vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(JSON.stringify({ errors: [] }), { status: 401 })));
        await expect(HunterService.find({ fullName: "Asha Rao", domain: "example.com" })).rejects.toThrow();
    });
});
