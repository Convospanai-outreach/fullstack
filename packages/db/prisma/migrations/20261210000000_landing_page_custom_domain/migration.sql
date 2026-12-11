-- A landing page can name the connected domain its links use; null keeps the team's default (oldest active) domain.
-- Removing the domain clears the choice instead of deleting the page.
ALTER TABLE IF EXISTS "LandingPage" ADD COLUMN IF NOT EXISTS "customDomainId" TEXT;

CREATE INDEX IF NOT EXISTS "LandingPage_customDomainId_idx" ON "LandingPage"("customDomainId");

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.tables WHERE table_name = 'LandingPage')
       AND NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'LandingPage_customDomainId_fkey') THEN
        ALTER TABLE "LandingPage" ADD CONSTRAINT "LandingPage_customDomainId_fkey"
            FOREIGN KEY ("customDomainId") REFERENCES "CustomDomain"("id") ON DELETE SET NULL ON UPDATE CASCADE;
    END IF;
END $$;
