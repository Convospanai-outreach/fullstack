-- Two paid add-ons, granted per team from the superadmin panel. Every existing team starts without them.
-- aiMaskingPurchased lets a team switch on maskAiPersonalData; edgeNodePurchased lets it connect its own edge node.
ALTER TABLE "OrganizationPolicy" ADD COLUMN "aiMaskingPurchased" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "OrganizationPolicy" ADD COLUMN "maskAiPersonalData" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "OrganizationPolicy" ADD COLUMN "edgeNodePurchased" BOOLEAN NOT NULL DEFAULT false;

-- Each node has its own key, so one customer's node never receives a key that opens another's.
ALTER TABLE "EdgeNode" ADD COLUMN "apiKeyEncrypted" JSONB;
