-- CreateEnum
CREATE TYPE "ValidationStatus" AS ENUM ('PASS', 'WARNING', 'FAIL');

-- AlterTable
ALTER TABLE "purchase_orders" ADD COLUMN "last_validated_at" TIMESTAMP(3),
ADD COLUMN "last_validation_status" "ValidationStatus",
ADD COLUMN "subtotal" DECIMAL(12,2),
ADD COLUMN "tax_amount" DECIMAL(12,2),
ADD COLUMN "tax_rate" DECIMAL(5,2),
ADD COLUMN "vendor_address" TEXT,
ADD COLUMN "vendor_gstin" TEXT;

-- CreateTable
CREATE TABLE "po_validation_runs" (
    "id" TEXT NOT NULL,
    "purchase_order_id" TEXT NOT NULL,
    "document_id" TEXT,
    "triggered_by_id" TEXT,
    "trigger_type" TEXT NOT NULL,
    "overall_status" "ValidationStatus" NOT NULL,
    "math_status" "ValidationStatus" NOT NULL,
    "reconciliation_status" "ValidationStatus" NOT NULL,
    "critical_count" INTEGER NOT NULL DEFAULT 0,
    "warning_count" INTEGER NOT NULL DEFAULT 0,
    "report" JSONB NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "po_validation_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "po_validation_runs_purchase_order_id_idx" ON "po_validation_runs"("purchase_order_id");

-- CreateIndex
CREATE INDEX "po_validation_runs_overall_status_idx" ON "po_validation_runs"("overall_status");

-- CreateIndex
CREATE INDEX "po_validation_runs_created_at_idx" ON "po_validation_runs"("created_at");

-- AddForeignKey
ALTER TABLE "po_validation_runs" ADD CONSTRAINT "po_validation_runs_purchase_order_id_fkey" FOREIGN KEY ("purchase_order_id") REFERENCES "purchase_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "po_validation_runs" ADD CONSTRAINT "po_validation_runs_document_id_fkey" FOREIGN KEY ("document_id") REFERENCES "po_documents"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "po_validation_runs" ADD CONSTRAINT "po_validation_runs_triggered_by_id_fkey" FOREIGN KEY ("triggered_by_id") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
