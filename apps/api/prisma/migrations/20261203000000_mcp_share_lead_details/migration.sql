-- Connected AI apps get lead details only where an admin allows it; every existing team starts with them hidden.
ALTER TABLE "OrganizationPolicy" ADD COLUMN "mcpShareLeadDetails" BOOLEAN NOT NULL DEFAULT false;
