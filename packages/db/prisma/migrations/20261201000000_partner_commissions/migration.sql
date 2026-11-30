-- Partner commissions (AFF-02): refunds and disputes recorded on invoices, the commission ledger, and payouts.
ALTER TABLE "Invoice" ADD COLUMN IF NOT EXISTS "refundedAmount" INTEGER;
ALTER TABLE "Invoice" ADD COLUMN IF NOT EXISTS "refundedAt" TIMESTAMP(3);
ALTER TABLE "Invoice" ADD COLUMN IF NOT EXISTS "disputedAt" TIMESTAMP(3);

CREATE TABLE IF NOT EXISTS "PartnerPayout" (
    "id" TEXT NOT NULL,
    "partnerId" TEXT NOT NULL,
    "currency" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "reference" TEXT,
    "createdBy" TEXT NOT NULL,
    "paidAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "PartnerPayout_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PartnerPayout_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "Partner"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX IF NOT EXISTS "PartnerPayout_partnerId_idx" ON "PartnerPayout"("partnerId");

CREATE TABLE IF NOT EXISTS "PartnerCommission" (
    "id" TEXT NOT NULL,
    "sourceKey" TEXT NOT NULL,
    "partnerId" TEXT NOT NULL,
    "teamReferralId" TEXT NOT NULL,
    "invoiceId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "amount" INTEGER NOT NULL,
    "currency" TEXT NOT NULL,
    "baseAmount" INTEGER NOT NULL,
    "rateBps" INTEGER NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "payableAt" TIMESTAMP(3) NOT NULL,
    "payoutId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    CONSTRAINT "PartnerCommission_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "PartnerCommission_partnerId_fkey" FOREIGN KEY ("partnerId") REFERENCES "Partner"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PartnerCommission_invoiceId_fkey" FOREIGN KEY ("invoiceId") REFERENCES "Invoice"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT "PartnerCommission_payoutId_fkey" FOREIGN KEY ("payoutId") REFERENCES "PartnerPayout"("id") ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS "PartnerCommission_sourceKey_key" ON "PartnerCommission"("sourceKey");
CREATE INDEX IF NOT EXISTS "PartnerCommission_partnerId_status_idx" ON "PartnerCommission"("partnerId", "status");
CREATE INDEX IF NOT EXISTS "PartnerCommission_invoiceId_idx" ON "PartnerCommission"("invoiceId");

-- Supabase exposes the public schema; the app connects as a role that bypasses RLS.
ALTER TABLE "public"."PartnerPayout" ENABLE ROW LEVEL SECURITY;
ALTER TABLE "public"."PartnerCommission" ENABLE ROW LEVEL SECURITY;
