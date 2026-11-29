-- Signup consent record. Additive only: two nullable User columns, no backfill.
-- Existing accounts read as null (signed up before the consent checkbox existed).
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "acceptedTermsAt" TIMESTAMP(3);
ALTER TABLE "User" ADD COLUMN IF NOT EXISTS "termsVersion" TEXT;
