-- Per-seat plans: how many seats the subscription pays for. Existing subscriptions are single-seat.
ALTER TABLE "Subscription" ADD COLUMN "seats" INTEGER NOT NULL DEFAULT 1;
