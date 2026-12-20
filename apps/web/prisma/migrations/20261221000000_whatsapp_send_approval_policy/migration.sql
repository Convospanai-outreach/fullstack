-- Teams may hold manual WhatsApp sends for approval; off by default, so no existing team changes behaviour.
ALTER TABLE "OrganizationPolicy" ADD COLUMN IF NOT EXISTS "requiresWhatsAppApproval" BOOLEAN NOT NULL DEFAULT false;
