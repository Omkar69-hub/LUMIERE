BEGIN;

ALTER TABLE "Order"
 ADD COLUMN "checkoutRequestSha256" TEXT;

ALTER TABLE "Order"
 ADD CONSTRAINT "Order_checkout_request_identity_valid"
 CHECK (
  "checkoutRequestSha256" IS NULL
  OR "checkoutRequestSha256" ~ '^[a-f0-9]{64}$'
 );

COMMIT;
