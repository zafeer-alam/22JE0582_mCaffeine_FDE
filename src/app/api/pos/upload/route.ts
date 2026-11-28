import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getClientIp } from "@/lib/auth";
import { requirePermission } from "@/lib/rbac";
import { canEditPO } from "@/lib/po-auth";
import {
  buildStoragePath,
  deletePdfFromStorage,
  uploadPdfToStorage,
  validatePdfUpload,
} from "@/lib/storage";
import { runPdfExtractionPipeline } from "@/lib/pdf-extractor";
import { checkRateLimit } from "@/lib/rate-limit";
import { logError, logInfo } from "@/lib/logger";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  const auth = await requirePermission(request, "po:edit");
  if (!auth.ok) {
    return auth.response;
  }

  const rl = checkRateLimit(`upload:${auth.user.id}`, 25, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many PDF upload requests. Please wait a moment and try again." },
      {
        status: 429,
        headers: { "Retry-After": String(rl.retryAfterSeconds) },
      }
    );
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return NextResponse.json(
      { error: "Expected multipart/form-data payload." },
      { status: 400 }
    );
  }

  const purchaseOrderId = formData.get("purchaseOrderId");
  const file = formData.get("file");
  const enableOcrField = formData.get("enableOcr");

  if (typeof purchaseOrderId !== "string" || !purchaseOrderId.trim()) {
    return NextResponse.json(
      { error: "purchaseOrderId is required." },
      { status: 400 }
    );
  }

  if (!(file instanceof File)) {
    return NextResponse.json(
      { error: "A PDF file is required." },
      { status: 400 }
    );
  }

  const poId = purchaseOrderId.trim();
  const po = await prisma.purchaseOrder.findUnique({
    where: { id: poId },
    select: { id: true, poNumber: true, creatorId: true, status: true },
  });

  if (!po) {
    return NextResponse.json(
      { error: "Purchase Order not found." },
      { status: 404 }
    );
  }

  const editCheck = canEditPO(auth.user, po);
  if (!editCheck.allowed) {
    return NextResponse.json(
      { error: editCheck.reason },
      { status: editCheck.httpStatus ?? 403 }
    );
  }

  const arrayBuffer = await file.arrayBuffer();
  const buffer = Buffer.from(arrayBuffer);

  const validation = validatePdfUpload({
    filename: file.name,
    mimeType: file.type,
    buffer,
  });

  if (!validation.valid || !validation.sanitizedFilename) {
    return NextResponse.json(
      { error: validation.error || "Invalid PDF file." },
      { status: validation.httpStatus ?? 400 }
    );
  }

  let storagePath: string;
  try {
    storagePath = buildStoragePath(po.id, validation.sanitizedFilename);
  } catch {
    return NextResponse.json(
      { error: "Invalid Purchase Order identifier." },
      { status: 400 }
    );
  }

  // 1. Upload to private Supabase Storage
  try {
    await uploadPdfToStorage(storagePath, buffer);
  } catch {
    return NextResponse.json(
      { error: "Unable to store uploaded PDF. Please try again." },
      { status: 502 }
    );
  }

  // 2. Run L1 (+ optional L2 OCR fallback) extraction
  const enableOcrFallback =
    enableOcrField === "false"
      ? false
      : enableOcrField === "true"
        ? true
        : undefined;

  const extraction = await runPdfExtractionPipeline(buffer, {
    enableOcrFallback,
  });

  const ipAddress = getClientIp(request);

  // 3. Persist metadata & audit log transactionally; clean up orphaned storage object on failure
  try {
    const document = await prisma.$transaction(async (tx) => {
      const createdDoc = await tx.pODocument.create({
        data: {
          purchaseOrderId: po.id,
          originalFilename: validation.sanitizedFilename!,
          storagePath,
          mimeType: "application/pdf",
          fileSize: buffer.length,
          extractionStatus: extraction.status,
          extractionMethod: extraction.method,
          extractedText: extraction.extractedText || null,
          pageTexts: extraction.pages as unknown as Prisma.InputJsonValue,
          structuredData: extraction.structuredData
            ? (extraction.structuredData as unknown as Prisma.InputJsonValue)
            : undefined,
          extractionError: extraction.error,
          uploadedById: auth.user.id,
        },
        include: {
          uploadedBy: { select: { id: true, name: true, email: true } },
        },
      });

      await tx.purchaseOrder.update({
        where: { id: po.id },
        data: {
          pdfStorageKey: storagePath,
          extractionMethod: extraction.method,
        },
      });

      await tx.auditLog.create({
        data: {
          userId: auth.user.id,
          purchaseOrderId: po.id,
          action: "PO_DOCUMENT_UPLOADED",
          entityType: "PODocument",
          entityId: createdDoc.id,
          metadata: {
            poNumber: po.poNumber,
            originalFilename: createdDoc.originalFilename,
            fileSize: createdDoc.fileSize,
            extractionStatus: createdDoc.extractionStatus,
            extractionMethod: createdDoc.extractionMethod,
          },
          ipAddress,
        },
      });

      return createdDoc;
    });

    logInfo("api.pos.upload", "PDF uploaded and extracted", {
      poId: po.id,
      documentId: document.id,
      extractionStatus: document.extractionStatus,
      extractionMethod: document.extractionMethod,
      userId: auth.user.id,
    });

    return NextResponse.json(
      {
        document: {
          id: document.id,
          purchaseOrderId: document.purchaseOrderId,
          originalFilename: document.originalFilename,
          mimeType: document.mimeType,
          fileSize: document.fileSize,
          extractionStatus: document.extractionStatus,
          extractionMethod: document.extractionMethod,
          extractedText: document.extractedText,
          pageTexts: document.pageTexts,
          structuredData: document.structuredData,
          extractionError: document.extractionError,
          createdAt: document.createdAt.toISOString(),
          uploadedBy: document.uploadedBy,
        },
      },
      { status: 201 }
    );
  } catch (err) {
    // Clean up orphaned object in Supabase Storage
    await deletePdfFromStorage(storagePath);
    logError(
      "api.pos.upload",
      "Database persistence failed after storage upload; cleaned up orphaned file",
      err,
      { poId: po.id, userId: auth.user.id }
    );
    return NextResponse.json(
      { error: "Unable to save document metadata. Upload was rolled back." },
      { status: 500 }
    );
  }
}
