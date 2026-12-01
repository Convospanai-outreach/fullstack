import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";

const { findUnique } = vi.hoisted(() => ({ findUnique: vi.fn() }));
vi.mock("@/lib/db", () => ({ prisma: { organizationPolicy: { findUnique } } }));

import { RequestContext } from "@/lib/requestContext";
import { aiMaskingOn } from "./maskingPolicy";

const ON = new Set(["team-on"]);

describe("aiMaskingOn", () => {
    beforeEach(() => {
        vi.stubEnv("LLM_PII_MASKING", "");
        findUnique.mockReset();
        findUnique.mockImplementation(async ({ where }: any) => ({ maskAiPersonalData: ON.has(where.organizationId) }));
    });
    afterEach(() => { vi.unstubAllEnvs(); });

    it("keeps teams apart, also when their calls overlap", async () => {
        const teams = ["team-on", "team-off", "team-on", "team-off"];
        expect(await Promise.all(teams.map((t) => aiMaskingOn(t)))).toEqual([true, false, true, false]);
    });

    it("sees a change at once", async () => {
        findUnique.mockResolvedValueOnce({ maskAiPersonalData: false }).mockResolvedValueOnce({ maskAiPersonalData: true });
        expect(await aiMaskingOn("t")).toBe(false);
        expect(await aiMaskingOn("t")).toBe(true);
    });

    it("is off for a team with no policy yet", async () => {
        findUnique.mockResolvedValue(null);
        expect(await aiMaskingOn("t")).toBe(false);
    });

    it("masks when the setting cannot be read", async () => {
        findUnique.mockRejectedValue(new Error("database unavailable"));
        expect(await aiMaskingOn("t")).toBe(true);
    });

    it("is off when the column does not exist yet", async () => {
        findUnique.mockRejectedValue(Object.assign(new Error("no column"), { code: "P2022" }));
        expect(await aiMaskingOn("t")).toBe(false);
    });

    it("uses the signed-in team when none is given, and the given team first", async () => {
        const inTeam = <T>(teamId: string, fn: () => T) => RequestContext.run({ correlationId: "c", teamId }, fn);
        expect(await inTeam("team-on", () => aiMaskingOn())).toBe(true);
        expect(await inTeam("team-on", () => aiMaskingOn("team-off"))).toBe(false);
        expect(await aiMaskingOn()).toBe(false);
    });

    it("is on for every team when the server switch is on", async () => {
        vi.stubEnv("LLM_PII_MASKING", "on");
        expect(await aiMaskingOn("team-off")).toBe(true);
        expect(await aiMaskingOn()).toBe(true);
    });
});
