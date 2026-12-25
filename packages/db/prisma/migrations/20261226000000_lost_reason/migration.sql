-- Why a deal was lost, given by the person who closed it. Empty means not given; nothing is filled in for older deals.
ALTER TABLE "Lead" ADD COLUMN "lostReason" TEXT;
ALTER TABLE "Lead" ADD COLUMN "lostNote" TEXT;
