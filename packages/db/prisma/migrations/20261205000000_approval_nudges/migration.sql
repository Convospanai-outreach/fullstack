-- When approvers were reminded that an approval had waited 18 hours; null = not yet.
ALTER TABLE "ApprovalRequest" ADD COLUMN "nudgedAt" TIMESTAMP(3);
