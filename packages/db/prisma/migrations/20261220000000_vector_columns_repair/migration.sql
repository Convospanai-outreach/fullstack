-- Repairs the pgvector columns where production lacks them. 20260908130000_add_vector_embeddings was
-- recorded in production as `manual-apply` and never ran there, so (checked read-only by the owner, 2026-12-20)
-- "KnowledgeItem"."embedding" is still the old `text` column and "AgentMemory" has no "embedding" at all. The app
-- writes `embedding = $1::vector` and searches with `<=>`, so semantic search silently falls back to keyword search.
-- 20261212000000_vector_hnsw_indexes skipped the HNSW indexes for the same reason.
--
-- Every step is guarded, so this is a no-op on a database that already has vector columns (fresh databases, CI):
-- it never fails the deploy, and it does nothing if the pgvector type is unavailable.
--   1. KnowledgeItem.embedding text -> vector(1536). A value is kept when it is a 1536-dimension vector literal
--      (what the app wrote through the text column) and becomes NULL otherwise. NULL only means "not embedded yet":
--      the app falls back to keyword search and src/scripts/backfill-knowledge-embeddings.ts re-embeds it.
--   2. AgentMemory.embedding vector(1536) added when missing.
--   3. The two HNSW indexes created when missing.
-- Plain statements, not CONCURRENTLY (it cannot run in a DO block): production had 1 KnowledgeItem and 0 AgentMemory rows.
DO $$
BEGIN
  BEGIN
    CREATE EXTENSION IF NOT EXISTS vector;
  EXCEPTION WHEN OTHERS THEN
    RAISE NOTICE 'pgvector extension unavailable: %', SQLERRM;
  END;

  IF NOT EXISTS (SELECT 1 FROM pg_type WHERE typname = 'vector') THEN
    RAISE NOTICE 'vector type missing, skipping the embedding column repair';
    RETURN;
  END IF;

  IF EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'KnowledgeItem' AND column_name = 'embedding' AND udt_name = 'text'
  ) THEN
    ALTER TABLE "KnowledgeItem" ALTER COLUMN "embedding" TYPE vector(1536) USING (
      CASE WHEN "embedding" ~ '^\[[-+0-9.eE, ]+\]$'
        THEN CASE WHEN vector_dims("embedding"::vector) = 1536 THEN "embedding"::vector(1536) END
      END
    );
  ELSIF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'KnowledgeItem' AND column_name = 'embedding'
  ) THEN
    ALTER TABLE "KnowledgeItem" ADD COLUMN "embedding" vector(1536);
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'AgentMemory' AND column_name = 'embedding'
  ) THEN
    ALTER TABLE "AgentMemory" ADD COLUMN "embedding" vector(1536);
  END IF;

  IF to_regclass('"KnowledgeItem_embedding_hnsw_idx"') IS NULL AND EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'KnowledgeItem' AND column_name = 'embedding' AND udt_name = 'vector'
  ) THEN
    CREATE INDEX "KnowledgeItem_embedding_hnsw_idx" ON "KnowledgeItem" USING hnsw ("embedding" vector_cosine_ops);
  END IF;
  IF to_regclass('"AgentMemory_embedding_hnsw_idx"') IS NULL AND EXISTS (
    SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public' AND table_name = 'AgentMemory' AND column_name = 'embedding' AND udt_name = 'vector'
  ) THEN
    CREATE INDEX "AgentMemory_embedding_hnsw_idx" ON "AgentMemory" USING hnsw ("embedding" vector_cosine_ops);
  END IF;
END
$$;
