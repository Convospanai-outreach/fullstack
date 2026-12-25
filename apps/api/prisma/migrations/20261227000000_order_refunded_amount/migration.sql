-- How much of an order has been refunded so far, in the same unit as "amount". Refunds made before this was added are not filled in.
ALTER TABLE "Order" ADD COLUMN "refundedAmount" INTEGER NOT NULL DEFAULT 0;
