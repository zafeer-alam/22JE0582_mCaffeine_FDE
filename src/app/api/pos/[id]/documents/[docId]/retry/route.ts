import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getClientIp } from "@/lib/auth";
import { requirePermission } from "@/lib/rbac";
import { canEditPO } from "@/lib/po-auth";
import { downloadPdfFromStorage } from "@/lib/storage";
import { runPdfExtractionPipeline } from "@/lib/pdf-extractor";
import { logError, logInfo } from "@/lib/logger";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string; docId: string }> };

export async function POST(request: NextRequest, context: RouteContext) {
  const auth = await requirePermission(request, "po:edit");
  if (!auth.ok) {
    return auth.response;
  }

  const { id, docId } = await context.params;
  const ipAddress = getClientIp(request);

  try {
    const po = await prisma.purchaseOrder.findUnique({
      where: { id },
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

    const doc = await prisma.pODocument.findFirst({
      where: { id: docId, purchaseOrderId: po.id },
    });

    if (!doc) {
      return NextResponse.json(
        { error: "Document not found for this Purchase Order." },
        { status: 404 }
      );
    }

    const buffer = await downloadPdfFromStorage(doc.storagePath);
    const extraction = await runPdfExtractionPipeline(buffer, {
      enableOcrFallback: true,
    });

    const updated = await prisma.$transaction(async (tx) => {
      const updatedDoc = await tx.pODocument.update({
        where: { id: doc.id },
        data: {
          extractionStatus: extraction.status,
          extractionMethod: extraction.method,
          extractedText: extraction.extractedText || null,
          pageTexts: extraction.pages as unknown as Prisma.InputJsonValue,
          structuredData: extraction.structuredData
            ? (extraction.structuredData as unknown as Prisma.InputJsonValue)
            : undefined,
          extractionError: extraction.error,
        },
        include: {
          uploadedBy: { select: { id: true, name: true, email: true } },
        },
      });

      await tx.auditLog.create({
        data: {
          userId: auth.user.id,
          purchaseOrderId: po.id,
          action: "PO_DOCUMENT_REEXTRACTED",
          entityType: "PODocument",
          entityId: updatedDoc.id,
          metadata: {
            poNumber: po.poNumber,
            extractionStatus: updatedDoc.extractionStatus,
            extractionMethod: updatedDoc.extractionMethod,
          },
          ipAddress,
        },
      });

      return updatedDoc;
    });

    logInfo("api.pos.doc.retry", "Re-ran PDF extraction", {
      poId: po.id,
      documentId: updated.id,
      extractionStatus: updated.extractionStatus,
      extractionMethod: updated.extractionMethod,
    });

    return NextResponse.json(
      {
        document: {
          id: updated.id,
          purchaseOrderId: updated.purchaseOrderId,
          originalFilename: updated.originalFilename,
          mimeType: updated.mimeType,
          fileSize: updated.fileSize,
          extractionStatus: updated.extractionStatus,
          extractionMethod: updated.extractionMethod,
          extractedText: updated.extractedText,
          pageTexts: updated.pageTexts,
          structuredData: updated.structuredData,
          extractionError: updated.extractionError,
          createdAt: updated.createdAt.toISOString(),
          uploadedBy: updated.uploadedBy,
        },
      },
      { status: 200 }
    );
  } catch (err) {
    logError("api.pos.doc.retry", "Failed to retry PDF extraction", err, {
      poId: id,
      docId,
    });
    return NextResponse.json(
      { error: "Unable to retry document extraction." },
      { status: 500 }
    );
  }
}
