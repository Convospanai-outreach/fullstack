import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetCurrentContext, mockPrisma } = vi.hoisted(() => ({
    mockGetCurrentContext: vi.fn(),
    mockPrisma: {
        team: { findUnique: vi.fn(), update: vi.fn() },
    },
}));

vi.mock("@/lib/auth", () => ({ getCurrentContext: mockGetCurrentContext }));
vi.mock("@/lib/permissions", async (importOriginal) => ({ ...(await importOriginal<typeof import("@/lib/permissions")>()), checkTeamPermission: vi.fn().mockResolvedValue(true) }));
vi.mock("@/lib/db", () => ({ prisma: mockPrisma }));

function postRequest(body: unknown) {
    return new Request("http://localhost/api/studio/config", {
        method: "POST",
        body: JSON.stringify(body),
    }) as any;
}

describe("POST /api/studio/config - merges into the shared aiConfig blob", () => {
    beforeEach(() => {
        vi.clearAllMocks();
        mockGetCurrentContext.mockResolvedValue({ userId: "user-1", teamId: "team-1" });
    });

    it("preserves smtpConfig and apiKey already stored in aiConfig instead of overwriting them", async () => {
        mockPrisma.team.findUnique.mockResolvedValue({
            aiConfig: {
                smtpConfig: { host: "smtp.gmail.com", user: "team@example.com" },
                apiKey: "existing-gemini-key",
                tone: "Professional",
            },
        });
        mockPrisma.team.update.mockResolvedValue({});
        const { POST } = await import("./route");

        const response = await POST(postRequest({
            formality: "casual",
            directness: "high",
            talkingPoints: ["point a"],
            avoidWords: ["spam"],
        }));

        expect(response.status).toBe(200);
        expect(mockPrisma.team.update).toHaveBeenCalledWith({
            where: { id: "team-1" },
            data: {
                aiConfig: {
                    smtpConfig: { host: "smtp.gmail.com", user: "team@example.com" },
                    apiKey: "existing-gemini-key",
                    tone: "Professional",
                    formality: "casual",
                    directness: "high",
                    talkingPoints: ["point a"],
                    avoidWords: ["spam"],
                },
            },
        });
    });

    it("strips a caller-supplied smtpConfig/apiKey from the body instead of writing it through", async () => {
        mockPrisma.team.findUnique.mockResolvedValue({
            aiConfig: {
                smtpConfig: { host: "smtp.gmail.com", user: "team@example.com" },
                apiKey: "existing-gemini-key",
            },
        });
        mockPrisma.team.update.mockResolvedValue({});
        const { POST } = await import("./route");

        const response = await POST(postRequest({
            formality: "casual",
            smtpConfig: { host: "smtp.attacker.example", user: "attacker@evil.com", password: "hijacked" },
            apiKey: "attacker-key",
        }));

        expect(response.status).toBe(200);
        expect(mockPrisma.team.update).toHaveBeenCalledWith({
            where: { id: "team-1" },
            data: {
                aiConfig: {
                    smtpConfig: { host: "smtp.gmail.com", user: "team@example.com" },
                    apiKey: "existing-gemini-key",
                    formality: "casual",
                },
            },
        });
    });

    it("saves every field on the form and nothing else", async () => {
        const form = {
            formality: 40,
            directness: 60,
            talkingPoints: ["point a"],
            avoidWords: ["spam"],
            language: "fr-FR",
            market: "Europe",
            audience: "Founders",
            campaignObjective: "Book demos",
            audienceNeeds: "Speed",
            deckTitle: "Deck",
            presentationGoal: "Win",
            slideOutline: "1. Intro",
            contentRequirements: "Short",
        };
        mockPrisma.team.findUnique.mockResolvedValue({ aiConfig: { apiKey: "existing-key", market: "Global" } });
        mockPrisma.team.update.mockResolvedValue({});
        const { POST } = await import("./route");

        const response = await POST(postRequest({
            ...form,
            apiKey: "caller-key",
            providers: { openai: { apiKey: "caller-key" } },
            smtpConfig: { host: "smtp.example.test" },
        }));

        expect(response.status).toBe(200);
        expect(mockPrisma.team.update).toHaveBeenCalledWith({
            where: { id: "team-1" },
            data: { aiConfig: { apiKey: "existing-key", ...form } },
        });
    });

    it.each([
        ["not text", { audienceNeeds: { nested: true } }],
        ["too long", { audienceNeeds: "a".repeat(5001) }],
    ])("refuses a text field that is %s and saves nothing", async (_reason, body) => {
        const { POST } = await import("./route");

        const response = await POST(postRequest({ market: "Europe", ...body }));

        expect(response.status).toBe(400);
        expect((await response.json()).error).toBe("The audience needs field must be text of at most 5000 characters");
        expect(mockPrisma.team.update).not.toHaveBeenCalled();
    });

    it("rejects with no session", async () => {
        mockGetCurrentContext.mockResolvedValue({ userId: null, teamId: null });
        const { POST } = await import("./route");

        const response = await POST(postRequest({ formality: "casual" }));

        expect(response.status).toBe(401);
        expect(mockPrisma.team.update).not.toHaveBeenCalled();
    });
});

describe("GET /api/studio/config - returns only Studio's own fields", () => {
    const studioFields = {
        formality: "casual",
        directness: "high",
        talkingPoints: ["point a"],
        avoidWords: ["spam"],
        language: "fr",
        market: "France",
        audience: "Founders",
        campaignObjective: "Book demos",
        audienceNeeds: "Speed",
        deckTitle: "Deck",
        presentationGoal: "Win",
        slideOutline: "Intro",
        contentRequirements: "Short",
    };

    beforeEach(() => {
        vi.clearAllMocks();
        mockGetCurrentContext.mockResolvedValue({ userId: "user-1", teamId: "team-1" });
    });

    it("leaves out everything else stored in aiConfig", async () => {
        mockPrisma.team.findUnique.mockResolvedValue({
            aiConfig: {
                ...studioFields,
                apiKey: "stored-key",
                providers: { openai: { apiKey: "stored-provider-key", model: "gpt-4o-mini" } },
                smtpConfig: { host: "smtp.example.test", user: "team@example.test", encryptedPassword: "stored-password" },
                tone: "Professional",
            },
        });
        const { GET } = await import("./route");

        const response = await GET(new Request("http://localhost/api/studio/config") as any);

        expect(response.status).toBe(200);
        expect(await response.json()).toEqual({ config: studioFields });
    });

    it("returns null when the team has saved nothing", async () => {
        mockPrisma.team.findUnique.mockResolvedValue({ aiConfig: null });
        const { GET } = await import("./route");

        expect(await (await GET(new Request("http://localhost/api/studio/config") as any)).json()).toEqual({ config: null });
    });
});
