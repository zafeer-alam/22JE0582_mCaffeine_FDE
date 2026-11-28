-- CreateEnum
CREATE TYPE "ApprovalStepStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "FinanceReviewStatus" AS ENUM ('NOT_REQUIRED', 'PENDING', 'VERIFIED', 'REJECTED');

-- CreateEnum
CREATE TYPE "NotificationType" AS ENUM ('PO_SUBMITTED', 'PO_APPROVED_L1', 'PO_APPROVED_FINAL', 'PO_REJECTED', 'FINANCE_REVIEW_REQUESTED', 'FINANCE_VERIFIED', 'FINANCE_REJECTED');

-- AlterTable
ALTER TABLE "purchase_orders" ADD COLUMN "current_approval_level" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN "finance_notes" TEXT,
ADD COLUMN "finance_reviewed_at" TIMESTAMP(3),
ADD COLUMN "finance_reviewed_by_id" TEXT,
ADD COLUMN "finance_status" "FinanceReviewStatus" NOT NULL DEFAULT 'NOT_REQUIRED',
ADD COLUMN "gst_verified" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN "required_approval_levels" INTEGER NOT NULL DEFAULT 1;

-- CreateTable
CREATE TABLE "po_approval_steps" (
    "id" TEXT NOT NULL,
    "purchase_order_id" TEXT NOT NULL,
    "level" INTEGER NOT NULL,
    "required_role" "RoleName" NOT NULL,
    "status" "ApprovalStepStatus" NOT NULL DEFAULT 'PENDING',
    "decided_by_id" TEXT,
    "decided_at" TIMESTAMP(3),
    "remark" TEXT,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "po_approval_steps_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" TEXT NOT NULL,
    "user_id" TEXT NOT NULL,
    "purchase_order_id" TEXT,
    "type" "NotificationType" NOT NULL,
    "title" TEXT NOT NULL,
    "message" TEXT NOT NULL,
    "is_read" BOOLEAN NOT NULL DEFAULT false,
    "read_at" TIMESTAMP(3),
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "purchase_orders_finance_reviewed_by_id_idx" ON "purchase_orders"("finance_reviewed_by_id");

-- CreateIndex
CREATE INDEX "purchase_orders_finance_status_idx" ON "purchase_orders"("finance_status");

-- CreateIndex
CREATE UNIQUE INDEX "po_approval_steps_purchase_order_id_level_key" ON "po_approval_steps"("purchase_order_id", "level");

-- CreateIndex
CREATE INDEX "po_approval_steps_purchase_order_id_idx" ON "po_approval_steps"("purchase_order_id");

-- CreateIndex
CREATE INDEX "po_approval_steps_status_idx" ON "po_approval_steps"("status");

-- CreateIndex
CREATE INDEX "notifications_user_id_is_read_idx" ON "notifications"("user_id", "is_read");

-- CreateIndex
CREATE INDEX "notifications_created_at_idx" ON "notifications"("created_at");

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_finance_reviewed_by_id_fkey" FOREIGN KEY ("finance_reviewed_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "po_approval_steps" ADD CONSTRAINT "po_approval_steps_purchase_order_id_fkey" FOREIGN KEY ("purchase_order_id") REFERENCES "purchase_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "po_approval_steps" ADD CONSTRAINT "po_approval_steps_decided_by_id_fkey" FOREIGN KEY ("decided_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_user_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_purchase_order_id_fkey" FOREIGN KEY ("purchase_order_id") REFERENCES "purchase_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;
