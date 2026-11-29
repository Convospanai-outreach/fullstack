-- Inbox read state for WhatsApp replies (they are listed straight from WhatsAppMessage).
ALTER TABLE "WhatsAppMessage" ADD COLUMN IF NOT EXISTS "isRead" BOOLEAN NOT NULL DEFAULT false;
-- Replies received before WhatsApp was in the Inbox list count as already seen, so the unread badge doesn't jump.
UPDATE "WhatsAppMessage" SET "isRead" = true WHERE "direction" = 'INBOUND' AND "isRead" = false;
