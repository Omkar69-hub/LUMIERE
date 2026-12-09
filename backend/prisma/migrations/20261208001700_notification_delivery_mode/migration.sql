BEGIN;

CREATE TYPE "NotificationDeliveryMode" AS ENUM (
  'TEST',
  'LIVE'
);

ALTER TABLE "OrderNotification"
ADD COLUMN "deliveryMode" "NotificationDeliveryMode"
NOT NULL DEFAULT 'TEST';

-- Live delivery is deliberately unavailable.
ALTER TABLE "OrderNotification"
ADD CONSTRAINT "OrderNotification_test_mode_only"
CHECK ("deliveryMode" = 'TEST');

COMMIT;
