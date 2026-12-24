-- The Monday Growth Pulse email: its own switch, and one row per person, team and week sent.
ALTER TABLE "NotificationSettings" ADD COLUMN "weeklyPulseEnabled" BOOLEAN NOT NULL DEFAULT true;

-- People who turned the daily email off said no to summary emails, so this one starts switched off for them.
UPDATE "NotificationSettings" SET "weeklyPulseEnabled" = false WHERE "digestEnabled" = false;

CREATE TABLE "WeeklyPulseLog" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "teamId" TEXT NOT NULL,
    "weekStart" DATE NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "WeeklyPulseLog_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "WeeklyPulseLog_userId_fkey" FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "WeeklyPulseLog_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE UNIQUE INDEX "WeeklyPulseLog_userId_teamId_weekStart_key" ON "WeeklyPulseLog"("userId", "teamId", "weekStart");
CREATE INDEX "WeeklyPulseLog_weekStart_idx" ON "WeeklyPulseLog"("weekStart");

-- Supabase exposes the public schema; the app connects as a role that bypasses RLS.
ALTER TABLE "public"."WeeklyPulseLog" ENABLE ROW LEVEL SECURITY;
