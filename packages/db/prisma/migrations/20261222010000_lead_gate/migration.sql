-- Lead gate: a person's decision on a checked lead, the ones remembered per audience, and the team's switch (off).
-- New columns only; every one is empty or off for existing rows.
ALTER TABLE "LeadCheck" ADD COLUMN IF NOT EXISTS "decision" TEXT;
ALTER TABLE "LeadCheck" ADD COLUMN IF NOT EXISTS "decidedLabel" TEXT;
ALTER TABLE "LeadCheck" ADD COLUMN IF NOT EXISTS "decidedById" TEXT;
ALTER TABLE "LeadCheck" ADD COLUMN IF NOT EXISTS "decidedAt" TIMESTAMP(3);
ALTER TABLE "ICP" ADD COLUMN IF NOT EXISTS "leadDecisions" JSONB NOT NULL DEFAULT '{}';
ALTER TABLE "OrganizationPolicy" ADD COLUMN IF NOT EXISTS "requiresLeadCheck" BOOLEAN NOT NULL DEFAULT false;
