-- AI summary shown in an approval's context capsule; null until a reviewer asks for one.
ALTER TABLE "ApprovalRequest" ADD COLUMN "contextSummary" TEXT;
ALTER TABLE "ApprovalRequest" ADD COLUMN "contextSummaryAt" TIMESTAMP(3);
