-- Ad spend: what a team spent, typed in or imported from a CSV. New table only; no existing row changes.
CREATE TABLE IF NOT EXISTS "AdSpend" (
    "id" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "channel" TEXT NOT NULL,
    "campaignName" TEXT NOT NULL DEFAULT '',
    "startDate" DATE NOT NULL,
    "endDate" DATE NOT NULL,
    "amount" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "entry" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "AdSpend_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "AdSpend_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "AdSpend_teamId_channel_campaignName_startDate_endDate_curre_key" ON "AdSpend"("teamId", "channel", "campaignName", "startDate", "endDate", "currency");

-- Supabase exposes the public schema; the app connects as a role that bypasses RLS.
ALTER TABLE "public"."AdSpend" ENABLE ROW LEVEL SECURITY;
