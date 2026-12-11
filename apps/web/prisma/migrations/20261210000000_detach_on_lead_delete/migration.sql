-- Deleting a lead keeps its sent emails (for send statistics) and its consent records, without the lead.
-- The foreign keys to Lead stay ON DELETE RESTRICT: deleteLeads() detaches or erases rows itself.
ALTER TABLE "Email" ALTER COLUMN "leadId" DROP NOT NULL;
ALTER TABLE "ConsentLedger" ALTER COLUMN "leadId" DROP NOT NULL;

ALTER TABLE "ConsentLedger" ADD COLUMN "teamId" TEXT;
ALTER TABLE "ConsentLedger" ADD COLUMN "emailHash" TEXT;
ALTER TABLE "ConsentLedger" ADD COLUMN "phoneHash" TEXT;

CREATE INDEX "ConsentLedger_teamId_emailHash_idx" ON "ConsentLedger"("teamId", "emailHash");
CREATE INDEX "ConsentLedger_teamId_phoneHash_idx" ON "ConsentLedger"("teamId", "phoneHash");

ALTER TABLE "ConsentLedger" ADD CONSTRAINT "ConsentLedger_teamId_fkey" FOREIGN KEY ("teamId") REFERENCES "Team"("id") ON DELETE CASCADE ON UPDATE CASCADE;
