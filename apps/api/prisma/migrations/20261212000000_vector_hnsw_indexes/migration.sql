-- Creates the two pgvector HNSW indexes where they are missing. 20260908130000_add_vector_embeddings
-- defines them, but production recorded it as `manual-apply` and never got them (checked read-only: no *_hnsw_idx
-- there). A no-op on a database that has them, so fresh databases and CI are unchanged.
--
-- Guarded, not CONCURRENTLY: that cannot run inside a DO block, and a plain CREATE INDEX on these tables is
-- instant (1 KnowledgeItem row, 0 AgentMemory rows in production when written). Each index is also skipped when
-- its column is not a vector, so a database without the column does not fail the deploy.
DO $$
BEGIN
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
