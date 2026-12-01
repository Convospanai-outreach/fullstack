import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

const { findUnique } = vi.hoisted(() => ({ findUnique: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { organizationPolicy: { findUnique } } }));

import { aiMaskingOn } from "./maskingPolicy";

describe("aiMaskingOn", () => {
    beforeEach(() => {
        vi.stubEnv("LLM_PII_MASKING", "");
        findUnique.mockReset();
        findUnique.mockImplementation(async ({ where }: any) => ({ maskAiPersonalData: where.organizationId === "team-on" }));
    });
    afterEach(() => { vi.unstubAllEnvs(); });

    it("keeps teams apart, and is off with no team", async () => {
        expect(await Promise.all(["team-on", "team-off", null].map((t) => aiMaskingOn(t)))).toEqual([true, false, false]);
    });

    it("masks when the setting cannot be read, except when the column does not exist yet", async () => {
        findUnique.mockRejectedValueOnce(new Error("database unavailable"));
        expect(await aiMaskingOn("t")).toBe(true);
        findUnique.mockRejectedValueOnce(Object.assign(new Error("no column"), { code: "P2022" }));
        expect(await aiMaskingOn("t")).toBe(false);
    });

    it("is on for every team when the server switch is on", async () => {
        vi.stubEnv("LLM_PII_MASKING", "on");
        expect(await aiMaskingOn("team-off")).toBe(true);
    });
});
