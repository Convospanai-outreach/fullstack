import { prisma } from "@/lib/db";
import { logger } from "@/lib/logger";
import { aiService } from "@/lib/aiService";
import { toVectorLiteral } from "@/lib/ai/vectorLiteral";

type VectorResult = {
    id: string;
    content: string;
    similarity: number;
    metadata?: any;
};

function tokenize(value: string) {
    return value
        .toLowerCase()
        .split(/[^a-z0-9]+/)
        .filter((token) => token.length >= 3);
}

function lexicalSimilarity(query: string, content: string) {
    const queryTokens = new Set(tokenize(query));
    if (queryTokens.size === 0) {
        return 0;
    }

    const contentTokens = new Set(tokenize(content));
    let overlap = 0;
    for (const token of queryTokens) {
        if (contentTokens.has(token)) {
            overlap += 1;
        }
    }

    return overlap / queryTokens.size;
}

// A vector match below this cosine similarity is noise, not knowledge: returning it would
// hand an unrelated passage to the caller as if it were grounding.
const MAX_SEARCH_LIMIT = 50;
export const MIN_VECTOR_SIMILARITY = 0.2;
// Keyword top-up for items without an embedding: at least a third of the query's words must appear.
const MIN_TOP_UP_OVERLAP = 0.34;

// Items are read in pages and only the best `limit` are kept, so every item is scored, not just the newest.
const LEXICAL_PAGE_SIZE = 500;
const LEXICAL_MAX_ITEMS = 10_000;

async function lexicalSearch(query: string, teamId: string, limit: number): Promise<VectorResult[]> {
    let best: VectorResult[] = [];
    let cursor: string | undefined;
    for (let scanned = 0; scanned < LEXICAL_MAX_ITEMS; scanned += LEXICAL_PAGE_SIZE) {
        const items = await prisma.knowledgeItem.findMany({
            where: { knowledgeBase: { teamId } },
            select: { id: true, content: true, metadata: true },
            orderBy: { id: "asc" },
            take: LEXICAL_PAGE_SIZE,
            ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
        });
        if (items.length === 0) break;
        cursor = items[items.length - 1]!.id;

        const scored = items
            .map((item) => ({
                id: item.id,
                content: item.content,
                similarity: lexicalSimilarity(query, item.content),
                metadata: item.metadata,
            }))
            .filter((item) => item.similarity > 0);
        best = best.concat(scored).sort((a, b) => b.similarity - a.similarity).slice(0, limit);
        if (items.length < LEXICAL_PAGE_SIZE) break;
    }
    return best;
}

/**
 * Stores the embedding for a saved item. Best-effort: on failure the item stays searchable by
 * keyword (and the backfill script can embed it later), so saving it must not fail.
 */
export async function embedKnowledgeItem(itemId: string, teamId: string, content: string): Promise<void> {
    try {
        const embedding = await aiService.getRagEmbedding(content, teamId);
        // Matching on content drops a vector that arrives after the text has changed again.
        await prisma.$executeRawUnsafe(
            `UPDATE "KnowledgeItem" SET embedding = $1::vector WHERE id = $2 AND content = $3`,
            toVectorLiteral(embedding),
            itemId,
            content
        );
    } catch (error: any) {
        logger.warn("[vectorStore] Failed to embed document, leaving it lexical-only", {
            itemId,
            error: error?.message ?? String(error),
        });
    }
}

export const vectorStore = {
    search: async (query?: string, teamId?: string, limit: number = 5): Promise<VectorResult[]> => {
        if (typeof query !== "string" || !query || !teamId) return [];
        // HTTP callers pass `limit` straight from a request body: a string or negative number is a SQL
        // error and a huge one scans the whole team's items.
        limit = Number.isInteger(limit) && limit >= 1 ? Math.min(limit, MAX_SEARCH_LIMIT) : 5;

        try {
            const embedding = await aiService.getRagEmbedding(query, teamId);
            const results = await prisma.$queryRawUnsafe<VectorResult[]>(
                `SELECT ki.id, ki.content, ki.metadata,
                        1 - (ki.embedding <=> $1::vector) AS similarity
                 FROM "KnowledgeItem" ki
                 JOIN "KnowledgeBase" kb ON ki."knowledgeBaseId" = kb.id
                 WHERE kb."teamId" = $2 AND ki.embedding IS NOT NULL
                   AND 1 - (ki.embedding <=> $1::vector) >= $4
                 ORDER BY ki.embedding <=> $1::vector
                 LIMIT $3`,
                toVectorLiteral(embedding),
                teamId,
                limit,
                MIN_VECTOR_SIMILARITY
            );
            if (results.length >= limit) return results;
            // Items saved before they were embedded (or whose embedding failed) cannot appear in a vector
            // search, so a short answer is topped up from keyword matches rather than hiding them. Only
            // unembedded items qualify: an embedded one left out above scored below the similarity floor.
            // The top-up is best-effort: if it fails the vector hits are still the answer.
            try {
                const seen = new Set(results.map((result) => result.id));
                const candidates = (await lexicalSearch(query, teamId, Math.min(limit * 4, 200)))
                    .filter((item) => !seen.has(item.id) && item.similarity >= MIN_TOP_UP_OVERLAP);
                if (candidates.length === 0) return results;
                const embedded = await prisma.$queryRawUnsafe<{ id: string }[]>(
                    `SELECT id FROM "KnowledgeItem" WHERE id = ANY($1::text[]) AND embedding IS NOT NULL`,
                    candidates.map((item) => item.id),
                );
                const hasEmbedding = new Set(embedded.map((row) => row.id));
                const lexical = candidates.filter((item) => !hasEmbedding.has(item.id));
                return [...results, ...lexical].slice(0, limit);
            } catch (error: any) {
                logger.warn("[vectorStore] Keyword top-up failed; returning vector matches only", { teamId, error: error?.message ?? String(error) });
                return results;
            }
        } catch (error: any) {
            logger.warn("[vectorStore] Vector search unavailable, falling back to lexical search", {
                teamId,
                error: error?.message ?? String(error),
            });
        }

        // No OpenAI key configured, or no items have been embedded yet
        // (ingested before this store started embedding, or embedding
        // failed at write time) - fall back to keyword overlap rather than
        // returning nothing.
        return lexicalSearch(query, teamId, limit);
    },
    addDocument: async (content?: string, knowledgeBaseId?: string, metadata?: any): Promise<any> => {
        if (!content || !knowledgeBaseId) return { success: false };
        const item = await prisma.knowledgeItem.create({
            data: {
                content,
                metadata,
                knowledgeBaseId,
            },
        });

        try {
            const kb = await prisma.knowledgeBase.findUnique({
                where: { id: knowledgeBaseId },
                select: { teamId: true },
            });
            if (kb?.teamId) await embedKnowledgeItem(item.id, kb.teamId, content);
        } catch (error: any) {
            // The item is saved, so failing to look up its team must not fail the save.
            logger.warn("[vectorStore] Could not embed new document", {
                itemId: item.id,
                error: error?.message ?? String(error),
            });
        }

        return { success: true, id: item.id };
    },
    formatContext: (results?: VectorResult[]): string => {
        if (!results || results.length === 0) return "";
        return results.map((result) => result.content).join("\n");
    },
};
