import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getClientIp } from "@/lib/auth";
import { requireAuth } from "@/lib/rbac";
import { canViewPO } from "@/lib/po-auth";
import { runPOValidationAndReconciliation } from "@/lib/po-reconciliation";
import { logError, logInfo } from "@/lib/logger";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

const validateBodySchema = z
  .object({
    documentId: z.string().trim().min(1).optional(),
    toleranceRupees: z.number().min(0).max(100).optional(),
  })
  .optional();

export async function POST(request: NextRequest, context: RouteContext) {
  const auth = await requireAuth(request);
  if (!auth.ok) {
    return auth.response;
  }

  const { id } = await context.params;

  let body: unknown = undefined;
  try {
    const text = await request.text();
    if (text.trim()) {
      body = JSON.parse(text);
    }
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body." },
      { status: 400 }
    );
  }

  const parsed = validateBodySchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid validation options." },
      { status: 400 }
    );
  }

  const opts = parsed.data;
  const ipAddress = getClientIp(request);

  try {
    const po = await prisma.purchaseOrder.findUnique({
      where: { id },
      include: {
        lineItems: { orderBy: { sortOrder: "asc" } },
        documents: {
          orderBy: { createdAt: "desc" },
          select: {
            id: true,
            extractionStatus: true,
            structuredData: true,
          },
        },
        _count: { select: { validationRuns: true } },
      },
    });

    if (!po || !canViewPO(auth.user, po)) {
      return NextResponse.json(
        { error: "Purchase Order not found." },
        { status: 404 }
      );
    }

    const targetDoc = opts?.documentId
      ? po.documents.find((d) => d.id === opts.documentId) ?? null
      : po.documents[0] ?? null;

    if (opts?.documentId && !targetDoc) {
      return NextResponse.json(
        { error: "Specified document does not belong to this Purchase Order." },
        { status: 404 }
      );
    }

    const report = runPOValidationAndReconciliation(
      {
        poNumber: po.poNumber,
        poDate: po.poDate.toISOString().slice(0, 10),
        vendorName: po.vendorName,
        vendorAddress: po.vendorAddress,
        vendorGstin: po.vendorGstin,
        subtotal: po.subtotal ? Number(po.subtotal.toString()) : null,
        taxAmount: po.taxAmount ? Number(po.taxAmount.toString()) : null,
        taxRate: po.taxRate ? Number(po.taxRate.toString()) : null,
        documentTotal: Number(po.documentTotal.toString()),
        lineItems: po.lineItems.map((li) => ({
          sku: li.sku,
          description: li.description,
          quantity: li.quantity,
          unitPrice: Number(li.unitPrice.toString()),
          totalAmount: Number(li.totalAmount.toString()),
        })),
      },
      targetDoc,
      {
        tolerancePaise:
          opts?.toleranceRupees !== undefined
            ? Math.round(opts.toleranceRupees * 100)
            : undefined,
      }
    );

    const isRevalidation = po._count.validationRuns > 0;
    const actionName = isRevalidation ? "PO_REVALIDATED" : "PO_VALIDATED";

    const run = await prisma.$transaction(async (tx) => {
      const createdRun = await tx.pOValidationRun.create({
        data: {
          purchaseOrderId: po.id,
          documentId: targetDoc?.id ?? null,
          triggeredById: auth.user.id,
          triggerType: isRevalidation ? "MANUAL_REVALIDATE" : "MANUAL_VALIDATE",
          overallStatus: report.overallStatus,
          mathStatus: report.mathStatus,
          reconciliationStatus: report.reconciliationStatus,
          criticalCount: report.criticalCount,
          warningCount: report.warningCount,
          report: report as unknown as Prisma.InputJsonValue,
        },
        include: {
          triggeredBy: { select: { id: true, name: true, email: true } },
        },
      });

      await tx.purchaseOrder.update({
        where: { id: po.id },
        data: {
          lastValidationStatus: report.overallStatus,
          lastValidatedAt: new Date(),
        },
      });

      await tx.auditLog.create({
        data: {
          userId: auth.user.id,
          purchaseOrderId: po.id,
          action: actionName,
          entityType: "POValidationRun",
          entityId: createdRun.id,
          metadata: {
            poNumber: po.poNumber,
            overallStatus: report.overallStatus,
            mathStatus: report.mathStatus,
            reconciliationStatus: report.reconciliationStatus,
            criticalCount: report.criticalCount,
            warningCount: report.warningCount,
            discrepancyCodes: report.discrepancies.map((d) => d.code),
          },
          ipAddress,
        },
      });

      return createdRun;
    }, { maxWait: 10000, timeout: 15000 });

    logInfo("api.pos.validate", "PO validation completed", {
      poId: po.id,
      overallStatus: report.overallStatus,
      criticalCount: report.criticalCount,
      warningCount: report.warningCount,
    });

    return NextResponse.json(
      {
        validationRun: {
          id: run.id,
          triggerType: run.triggerType,
          overallStatus: run.overallStatus,
          mathStatus: run.mathStatus,
          reconciliationStatus: run.reconciliationStatus,
          criticalCount: run.criticalCount,
          warningCount: run.warningCount,
          report,
          createdAt: run.createdAt.toISOString(),
          triggeredBy: run.triggeredBy,
        },
        report,
      },
      { status: 200 }
    );
  } catch (err) {
    logError("api.pos.validate", "Failed to validate purchase order", err, {
      poId: id,
      userId: auth.user.id,
    });
    return NextResponse.json(
      { error: "Unable to validate purchase order." },
      { status: 500 }
    );
  }
}
