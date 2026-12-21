import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({
    prisma: { $queryRawUnsafe: vi.fn(), knowledgeItem: { findMany: vi.fn() } },
    getRagEmbedding: vi.fn(),
}));
vi.mock("@/lib/db", () => ({ prisma: m.prisma }));
vi.mock("@/lib/aiService", () => ({ aiService: { getRagEmbedding: m.getRagEmbedding } }));
vi.mock("@/lib/ai/vectorLiteral", () => ({ toVectorLiteral: () => "[0.1,0.2]" }));
vi.mock("@/lib/logger", () => ({ logger: { warn: vi.fn(), info: vi.fn(), error: vi.fn() } }));

import { MIN_VECTOR_SIMILARITY, vectorStore } from "./vectorStore";

beforeEach(() => {
    vi.resetAllMocks();
    m.getRagEmbedding.mockResolvedValue([0.1, 0.2]);
});

describe("vectorStore.search", () => {
    it("asks the database only for matches above the minimum similarity", async () => {
        m.prisma.$queryRawUnsafe.mockResolvedValue([{ id: "a", content: "x", similarity: 0.9 }]);
        m.prisma.knowledgeItem.findMany.mockResolvedValue([]);
        await vectorStore.search("refund policy", "team-1", 1);
        const args = m.prisma.$queryRawUnsafe.mock.calls[0]!;
        expect(args[0]).toContain(">= $4");
        expect(args[args.length - 1]).toBe(MIN_VECTOR_SIMILARITY);
    });

    it("tops up a short vector answer with keyword matches on items that have no embedding", async () => {
        m.prisma.$queryRawUnsafe.mockResolvedValue([{ id: "a", content: "x", similarity: 0.9 }]);
        m.prisma.knowledgeItem.findMany.mockResolvedValue([
            { id: "a", content: "refund policy", metadata: null },
            { id: "b", content: "our refund policy is simple", metadata: null },
            { id: "c", content: "unrelated shipping text", metadata: null },
        ]);
        // "b" has no embedding; the second raw query reports which candidates do have one.
        m.prisma.$queryRawUnsafe.mockResolvedValueOnce([{ id: "a", content: "x", similarity: 0.9 }]).mockResolvedValueOnce([]);
        const results = await vectorStore.search("refund policy", "team-1", 3);
        expect(results.map((r) => r.id)).toEqual(["a", "b"]);
    });

    it("keyword search scores every page of items, not only the newest", async () => {
        m.prisma.$queryRawUnsafe.mockRejectedValue(new Error("no pgvector"));
        const page = (prefix: string, n: number, content: string) =>
            Array.from({ length: n }, (_, i) => ({ id: `${prefix}${String(i).padStart(4, "0")}`, content, metadata: null }));
        m.prisma.knowledgeItem.findMany
            .mockResolvedValueOnce(page("a", 500, "nothing relevant"))
            .mockResolvedValueOnce([{ id: "z-old", content: "refund policy details", metadata: null }]);
        const results = await vectorStore.search("refund policy", "team-1", 3);
        expect(results.map((r) => r.id)).toEqual(["z-old"]);
        expect(m.prisma.knowledgeItem.findMany).toHaveBeenCalledTimes(2);
    });

    it("replaces a bad or huge limit with a safe one before it reaches SQL", async () => {
        m.prisma.$queryRawUnsafe.mockResolvedValue([]);
        m.prisma.knowledgeItem.findMany.mockResolvedValue([]);
        const limitSent = () => m.prisma.$queryRawUnsafe.mock.calls.at(-1)![3];
        await vectorStore.search("refund", "team-1", "5; DROP" as unknown as number);
        expect(limitSent()).toBe(5);
        await vectorStore.search("refund", "team-1", -3);
        expect(limitSent()).toBe(5);
        await vectorStore.search("refund", "team-1", 1_000_000);
        expect(limitSent()).toBe(50);
    });

    it("returns nothing for a non-string query without calling the embedder", async () => {
        expect(await vectorStore.search({ q: 1 } as unknown as string, "team-1", 3)).toEqual([]);
        expect(m.getRagEmbedding).not.toHaveBeenCalled();
    });

    it("does not bring back an embedded item that the similarity floor excluded", async () => {
        m.prisma.$queryRawUnsafe
            .mockResolvedValueOnce([{ id: "a", content: "x", similarity: 0.9 }])
            .mockResolvedValueOnce([{ id: "b" }]);
        m.prisma.knowledgeItem.findMany.mockResolvedValue([{ id: "b", content: "our refund policy is simple", metadata: null }]);
        const results = await vectorStore.search("refund policy", "team-1", 3);
        expect(results.map((r) => r.id)).toEqual(["a"]);
    });

    it("keeps the vector matches when the keyword top-up fails", async () => {
        m.prisma.$queryRawUnsafe.mockResolvedValue([{ id: "a", content: "x", similarity: 0.9 }]);
        m.prisma.knowledgeItem.findMany.mockRejectedValue(new Error("db"));
        const results = await vectorStore.search("refund policy", "team-1", 3);
        expect(results.map((r) => r.id)).toEqual(["a"]);
    });
});
