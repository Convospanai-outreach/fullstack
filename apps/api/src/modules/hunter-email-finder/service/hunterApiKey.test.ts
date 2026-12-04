import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockGet } = vi.hoisted(() => ({ mockGet: vi.fn() }));
vi.mock("axios", () => ({ default: { get: mockGet } }));

import { hunterApiKey } from "./hunterApiKey";
import { hunterClient } from "./hunterClient";

// HUNTER_API_KEY is the documented name; hunterClient used to read only the older HUNTER_IO_API_KEY at import time,
// so the domain-search route failed whenever just the documented key was set.
describe("Hunter API key", () => {
    const saved = { documented: process.env["HUNTER_API_KEY"], legacy: process.env["HUNTER_IO_API_KEY"] };

    beforeEach(() => {
        vi.clearAllMocks();
        delete process.env["HUNTER_API_KEY"];
        delete process.env["HUNTER_IO_API_KEY"];
        mockGet.mockResolvedValue({ data: { data: { emails: [] }, meta: {} } });
    });

    afterEach(() => {
        for (const [name, value] of [["HUNTER_API_KEY", saved.documented], ["HUNTER_IO_API_KEY", saved.legacy]] as const) {
            if (value === undefined) delete process.env[name];
            else process.env[name] = value;
        }
    });

    it("accepts either name, preferring the documented one", () => {
        expect(hunterApiKey()).toBe("");
        process.env["HUNTER_IO_API_KEY"] = "legacy";
        expect(hunterApiKey()).toBe("legacy");
        process.env["HUNTER_API_KEY"] = "documented";
        expect(hunterApiKey()).toBe("documented");
    });

    it("the client uses the documented key, read at call time rather than import time", async () => {
        process.env["HUNTER_API_KEY"] = "documented-key";

        await hunterClient.domainSearch("example.com", 5);

        const config = mockGet.mock.calls[0][1] as { params: { api_key?: string } };
        expect(config.params.api_key).toBe("documented-key");
    });

    it("the client still works with the legacy name", async () => {
        process.env["HUNTER_IO_API_KEY"] = "legacy-key";

        await hunterClient.domainSearch("example.com", 5);

        const config = mockGet.mock.calls[0][1] as { params: { api_key?: string } };
        expect(config.params.api_key).toBe("legacy-key");
    });

    it("fails with a message that names the documented variable when neither is set", async () => {
        await expect(hunterClient.domainSearch("example.com", 5)).rejects.toThrow(/HUNTER_API_KEY is not set/);
        expect(mockGet).not.toHaveBeenCalled();
    });
});
