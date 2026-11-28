-- CreateEnum
CREATE TYPE "DocumentExtractionStatus" AS ENUM ('PENDING', 'COMPLETED', 'PARTIAL', 'UNREADABLE', 'FAILED');

-- CreateTable
CREATE TABLE "po_documents" (
    "id" TEXT NOT NULL,
    "purchase_order_id" TEXT NOT NULL,
    "original_filename" TEXT NOT NULL,
    "storage_path" TEXT NOT NULL,
    "mime_type" TEXT NOT NULL,
    "file_size" INTEGER NOT NULL,
    "extraction_status" "DocumentExtractionStatus" NOT NULL DEFAULT 'PENDING',
    "extraction_method" "ExtractionMethod" NOT NULL DEFAULT 'MANUAL',
    "extracted_text" TEXT,
    "page_texts" JSONB,
    "structured_data" JSONB,
    "extraction_error" TEXT,
    "uploaded_by_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "po_documents_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "po_documents_storage_path_key" ON "po_documents"("storage_path");

-- CreateIndex
CREATE INDEX "po_documents_purchase_order_id_idx" ON "po_documents"("purchase_order_id");

-- CreateIndex
CREATE INDEX "po_documents_uploaded_by_id_idx" ON "po_documents"("uploaded_by_id");

-- CreateIndex
CREATE INDEX "po_documents_extraction_status_idx" ON "po_documents"("extraction_status");

-- AddForeignKey
ALTER TABLE "po_documents" ADD CONSTRAINT "po_documents_purchase_order_id_fkey" FOREIGN KEY ("purchase_order_id") REFERENCES "purchase_orders"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "po_documents" ADD CONSTRAINT "po_documents_uploaded_by_id_fkey" FOREIGN KEY ("uploaded_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
