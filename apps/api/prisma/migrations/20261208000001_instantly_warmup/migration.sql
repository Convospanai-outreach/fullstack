-- Instantly.ai warm-up tracking: per-team API key (encrypted) and one row per sending domain.
CREATE TABLE IF NOT EXISTS "InstantlyWarmupSettings" (
    "teamId" TEXT NOT NULL,
    "encryptedApiKey" TEXT,
    "warmupGateOverride" BOOLEAN NOT NULL DEFAULT false,
    "overrideBy" TEXT,
    "overrideAt" TIMESTAMP(3),
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "InstantlyWarmupSettings_pkey" PRIMARY KEY ("teamId")
);

CREATE TABLE IF NOT EXISTS "InstantlyWarmupDomain" (
    "id" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "sendingDomain" TEXT NOT NULL,
    "warmupEmail" TEXT NOT NULL,
    "warmupStartedAt" TIMESTAMP(3),
    "lastHealthScore" INTEGER,
    "lastSyncedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "InstantlyWarmupDomain_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "InstantlyWarmupDomain_teamId_sendingDomain_key" ON "InstantlyWarmupDomain"("teamId", "sendingDomain");
CREATE UNIQUE INDEX IF NOT EXISTS "InstantlyWarmupDomain_warmupEmail_key" ON "InstantlyWarmupDomain"("warmupEmail");
CREATE INDEX IF NOT EXISTS "InstantlyWarmupDomain_teamId_idx" ON "InstantlyWarmupDomain"("teamId");

-- Supabase exposes the public schema; the app connects as a role that bypasses RLS.
ALTER TABLE "public"."InstantlyWarmupSettings" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."InstantlyWarmupDomain" ENABLE ROW LEVEL SECURITY;
