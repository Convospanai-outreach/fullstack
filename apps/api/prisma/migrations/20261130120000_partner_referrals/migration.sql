-- Partner referrals (AFF-01): partners, their links, clicks and the workspace each click was credited to.
CREATE TABLE IF NOT EXISTS "Partner" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'approved',
    "createdBy" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "Partner_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX IF NOT EXISTS "Partner_email_key" ON "Partner"("email");

CREATE TABLE IF NOT EXISTS "PartnerLink" (
    "id" TEXT NOT NULL,
    "partnerId" TEXT NOT NULL,
    "code" TEXT NOT NULL,
    "label" TEXT,
    "status" TEXT NOT NULL DEFAULT 'active',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "revokedAt" TIMESTAMP(3),
    CONSTRAINT "PartnerLink_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PartnerLink_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "Partner"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "PartnerLink_code_key" ON "PartnerLink"("code");
CREATE INDEX IF NOT EXISTS "PartnerLink_partnerId_idx" ON "PartnerLink"("partnerId");

CREATE TABLE IF NOT EXISTS "ReferralClick" (
    "id" TEXT NOT NULL,
    "linkId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "ReferralClick_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "ReferralClick_linkId_fkey" FOREIGN KEY ("linkId") REFERENCES "PartnerLink"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "ReferralClick_linkId_createdAt_idx" ON "ReferralClick"("linkId", "createdAt");

CREATE TABLE IF NOT EXISTS "TeamReferral" (
    "id" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "linkId" TEXT NOT NULL,
    "clickId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "TeamReferral_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "TeamReferral_linkId_fkey" FOREIGN KEY ("linkId") REFERENCES "PartnerLink"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "TeamReferral_clickId_fkey" FOREIGN KEY ("clickId") REFERENCES "ReferralClick"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "TeamReferral_teamId_key" ON "TeamReferral"("teamId");
CREATE UNIQUE INDEX IF NOT EXISTS "TeamReferral_clickId_key" ON "TeamReferral"("clickId");
CREATE INDEX IF NOT EXISTS "TeamReferral_linkId_idx" ON "TeamReferral"("linkId");

ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "pendingReferralClickId" TEXT;

-- Supabase exposes the public schema; the app connects as a role that bypasses RLS.
ALTER TABLE "public"."Partner" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."PartnerLink" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."ReferralClick" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."TeamReferral" ENABLE ROW LEVEL SECURITY;
