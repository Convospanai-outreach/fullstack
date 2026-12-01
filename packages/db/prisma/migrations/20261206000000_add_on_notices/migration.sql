-- When a paid add-on may be switched off after notice; null = no notice given.
ALTER TABLE "OrganizationPolicy" ADD COLUMN "aiMaskingEndsAt" TIMESTAMP(3);
ALTER TABLE "OrganizationPolicy" ADD COLUMN "edgeNodeEndsAt" TIMESTAMP(3);
