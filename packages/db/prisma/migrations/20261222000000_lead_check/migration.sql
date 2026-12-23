-- Lead check: one verdict per lead and audience. New table only; no existing row changes.
CREATE TABLE IF NOT EXISTS "LeadCheck" (
    "id" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "leadId" TEXT NOT NULL,
    "icpId" TEXT NOT NULL,
    "verdict" TEXT NOT NULL,
    "reason" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "score" INTEGER,
    "known" INTEGER NOT NULL,
    "specified" INTEGER NOT NULL,
    "facts" JSONB NOT NULL,
    "inputKey" TEXT NOT NULL,
    "leadUpdatedAt" TIMESTAMP(3) NOT NULL,
    "icpUpdatedAt" TIMESTAMP(3) NOT NULL,
    "waitingSince" TIMESTAMP(3),
    "checkedAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "LeadCheck_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "LeadCheck_leadId_fkey" FOREIGN KEY ("leadId") REFERENCES "Lead"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "LeadCheck_icpId_fkey" FOREIGN KEY ("icpId") REFERENCES "ICP"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "LeadCheck_leadId_icpId_key" ON "LeadCheck"("leadId", "icpId");
CREATE INDEX IF NOT EXISTS "LeadCheck_teamId_icpId_verdict_idx" ON "LeadCheck"("teamId", "icpId", "verdict");
CREATE INDEX IF NOT EXISTS "LeadCheck_icpId_idx" ON "LeadCheck"("icpId");

-- Supabase exposes the public schema; the app connects as a role that bypasses RLS.
ALTER TABLE "public"."LeadCheck" ENABLE ROW LEVEL SECURITY;
