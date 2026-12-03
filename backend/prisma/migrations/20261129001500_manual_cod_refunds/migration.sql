BEGIN;

CREATE TYPE "RefundChannel" AS ENUM ('RAZORPAY', 'COD_MANUAL');
CREATE TYPE "CodRefundMethod" AS ENUM ('CASH', 'UPI', 'BANK_TRANSFER');
ALTER TYPE "RefundStatus" ADD VALUE 'APPROVED';
ALTER TYPE "RefundStatus" ADD VALUE 'SIMULATED_SETTLED';

ALTER TABLE "Refund"
 ADD COLUMN "channel" "RefundChannel" NOT NULL DEFAULT 'RAZORPAY',
 ADD COLUMN "reason" TEXT,
 ADD COLUMN "method" "CodRefundMethod",
 ADD COLUMN "payoutReference" TEXT,
 ADD COLUMN "approvedAt" TIMESTAMP(3),
 ADD COLUMN "approvedById" TEXT,
 ADD COLUMN "approvalKey" TEXT,
 ADD COLUMN "settledAt" TIMESTAMP(3),
 ADD COLUMN "settledById" TEXT,
 ADD COLUMN "settlementKey" TEXT,
 ADD CONSTRAINT "Refund_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE,
 ADD CONSTRAINT "Refund_settledById_fkey" FOREIGN KEY ("settledById") REFERENCES "User"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

CREATE UNIQUE INDEX "Refund_payoutReference_key" ON "Refund"("payoutReference");
CREATE UNIQUE INDEX "Refund_approvalKey_key" ON "Refund"("approvalKey");
CREATE UNIQUE INDEX "Refund_settlementKey_key" ON "Refund"("settlementKey");

-- Compare status as text so this check can be installed in the same transaction as the enum additions.
ALTER TABLE "Refund" ADD CONSTRAINT "Refund_channel_state_check" CHECK (
 ("channel" = 'RAZORPAY'
  AND "status"::text IN ('CREATING', 'PENDING', 'PROCESSED', 'FAILED', 'REVIEW')
  AND "reason" IS NULL AND "approvedAt" IS NULL AND "approvedById" IS NULL AND "approvalKey" IS NULL
  AND "method" IS NULL AND "payoutReference" IS NULL AND "settledAt" IS NULL AND "settledById" IS NULL AND "settlementKey" IS NULL)
 OR
 ("channel" = 'COD_MANUAL' AND "providerRefundId" IS NULL
  AND "reason" IS NOT NULL AND length(btrim("reason")) >= 10
  AND "approvedAt" IS NOT NULL AND "approvedById" IS NOT NULL AND "approvalKey" IS NOT NULL
  AND (("status"::text = 'APPROVED'
        AND "method" IS NULL AND "payoutReference" IS NULL AND "settledAt" IS NULL AND "settledById" IS NULL AND "settlementKey" IS NULL)
       OR ("status"::text = 'SIMULATED_SETTLED'
        AND "method" IS NOT NULL AND "payoutReference" IS NOT NULL AND "payoutReference" LIKE 'SIM-%'
        AND "settledAt" IS NOT NULL AND "settledAt" >= "approvedAt" AND "settledById" IS NOT NULL AND "settlementKey" IS NOT NULL)))
);

COMMIT;
