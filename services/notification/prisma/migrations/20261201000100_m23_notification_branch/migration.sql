-- M2.3: the notification inbox can be filtered by branch.
-- Additive: one nullable column, no default, no backfill. NULL = the main branch or chain-wide
-- (every row written before M2.3); producers set it only for a branch other than main.
ALTER TABLE "notifications" ADD COLUMN "branchId" TEXT;
CREATE INDEX "notifications_recipientRole_branchId_createdAt_id_idx" ON "notifications"("recipientRole", "branchId", "createdAt", "id");
