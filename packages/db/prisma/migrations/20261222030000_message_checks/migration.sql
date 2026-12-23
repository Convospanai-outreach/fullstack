-- Message checks: the team's switch (off). One new column; it is off for existing rows.
ALTER TABLE "OrganizationPolicy" ADD COLUMN IF NOT EXISTS "checksMessages" BOOLEAN NOT NULL DEFAULT false;
