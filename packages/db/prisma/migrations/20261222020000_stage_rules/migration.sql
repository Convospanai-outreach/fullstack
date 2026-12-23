-- Stage rules: the team's switch (off). One new column; it is off for existing rows.
ALTER TABLE "OrganizationPolicy" ADD COLUMN IF NOT EXISTS "usesStageRules" BOOLEAN NOT NULL DEFAULT false;
