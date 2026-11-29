-- WhatsApp messages get the owning team, Meta's message id and Meta's timestamp. Additive only:
-- three nullable columns, a unique index on the message id (Meta retries webhooks, so the same
-- message can arrive twice), and a backfill of teamId from each message's lead.
ALTER TABLE "WhatsAppMessage" ADD COLUMN IF NOT EXISTS "teamId" TEXT;
ALTER TABLE "WhatsAppMessage" ADD COLUMN IF NOT EXISTS "providerMessageId" TEXT;
ALTER TABLE "WhatsAppMessage" ADD COLUMN IF NOT EXISTS "providerTimestamp" TIMESTAMP(3);
CREATE UNIQUE INDEX IF NOT EXISTS "WhatsAppMessage_providerMessageId_key" ON "WhatsAppMessage"("providerMessageId");
CREATE INDEX IF NOT EXISTS "WhatsAppMessage_teamId_createdAt_idx" ON "WhatsAppMessage"("teamId", "createdAt");
UPDATE "WhatsAppMessage" w SET "teamId" = l."teamId" FROM "Lead" l WHERE w."leadId" = l."id" AND w."teamId" IS NULL;
