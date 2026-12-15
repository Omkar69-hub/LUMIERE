BEGIN;

LOCK TABLE "PaymentEvent" IN ACCESS EXCLUSIVE MODE;

DO $$
BEGIN
 IF EXISTS (SELECT 1 FROM "PaymentEvent") THEN
  RAISE EXCEPTION 'Legacy payment events require explicit reconciliation before migration';
 END IF;
END
$$;

ALTER TABLE "PaymentEvent"
 ADD COLUMN "orderId" TEXT NOT NULL,
 ADD COLUMN "providerOrderId" TEXT NOT NULL,
 ADD COLUMN "providerPaymentId" TEXT NOT NULL,
 ADD COLUMN "amountPaise" INTEGER NOT NULL,
 ADD COLUMN "currency" TEXT NOT NULL,
 ADD COLUMN "transactionMode" "TransactionMode" NOT NULL,
 ADD COLUMN "bodySha256" TEXT NOT NULL;

CREATE UNIQUE INDEX "PaymentEvent_bodySha256_key"
 ON "PaymentEvent"("bodySha256");

CREATE INDEX "PaymentEvent_orderId_idx"
 ON "PaymentEvent"("orderId");

ALTER TABLE "PaymentEvent"
 ADD CONSTRAINT "PaymentEvent_orderId_fkey"
 FOREIGN KEY ("orderId")
 REFERENCES "Order"("id")
 ON DELETE RESTRICT ON UPDATE CASCADE;

ALTER TABLE "PaymentEvent"
 ADD CONSTRAINT "PaymentEvent_identity_valid"
 CHECK (
  "id" ~ '^[A-Za-z0-9_-]{1,200}$'
  AND "providerOrderId" ~ '^order_[A-Za-z0-9]+$'
  AND "providerPaymentId" ~ '^pay_[A-Za-z0-9]+$'
  AND "amountPaise" BETWEEN 100 AND 2000000000
  AND "currency" = 'INR'
  AND "transactionMode" = 'TEST'
  AND "bodySha256" ~ '^[a-f0-9]{64}$'
 );

COMMIT;
