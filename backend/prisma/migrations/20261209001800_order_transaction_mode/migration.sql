BEGIN;

CREATE TYPE "TransactionMode" AS ENUM (
  'TEST',
  'LIVE'
);

ALTER TABLE "Order"
ADD COLUMN "transactionMode" "TransactionMode"
NOT NULL DEFAULT 'TEST';

-- Genuine commercial transactions are not yet authorized.
ALTER TABLE "Order"
ADD CONSTRAINT "Order_test_transaction_only"
CHECK ("transactionMode" = 'TEST');

COMMIT;
