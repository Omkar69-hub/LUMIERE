ALTER TABLE "ProductVariant" ADD COLUMN "damagedStock" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "ProductVariant" ADD CONSTRAINT "ProductVariant_damagedStock_nonnegative" CHECK ("damagedStock" >= 0);
CREATE TABLE "StockMovement" (
 "id" TEXT NOT NULL, "variantId" TEXT NOT NULL, "kind" TEXT NOT NULL,
 "availableDelta" INTEGER NOT NULL, "damagedDelta" INTEGER NOT NULL,
 "availableAfter" INTEGER NOT NULL, "damagedAfter" INTEGER NOT NULL,
 "reason" TEXT NOT NULL, "actorId" TEXT, "actorName" TEXT, "orderId" TEXT, "orderItemId" TEXT,
 "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
 CONSTRAINT "StockMovement_pkey" PRIMARY KEY ("id"),
 CONSTRAINT "StockMovement_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "ProductVariant"("id") ON DELETE CASCADE ON UPDATE CASCADE
);
CREATE INDEX "StockMovement_variantId_createdAt_idx" ON "StockMovement"("variantId","createdAt");
CREATE INDEX "StockMovement_orderItemId_idx" ON "StockMovement"("orderItemId");
INSERT INTO "StockMovement" ("id","variantId","kind","availableDelta","damagedDelta","availableAfter","damagedAfter","reason")
SELECT gen_random_uuid()::text,"id",'OPENING_BALANCE',"stock",0,"stock",0,'Opening balance at inventory ledger activation; earlier movements not reconstructed.' FROM "ProductVariant";
