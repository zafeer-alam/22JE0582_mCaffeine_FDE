import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getClientIp } from "@/lib/auth";
import { requirePermission } from "@/lib/rbac";
import { serializePO } from "@/lib/po-auth";
import { runPOValidationAndReconciliation } from "@/lib/po-reconciliation";
import { APPROVER_ROLES, notifyRoles } from "@/lib/approval-routing";
import { logError, logInfo, logWarn } from "@/lib/logger";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, context: RouteContext) {
  const auth = await requirePermission(request, "po:create");
  if (!auth.ok) {
    return auth.response;
  }

  const { id } = await context.params;
  const ipAddress = getClientIp(request);

  try {
    const existing = await prisma.purchaseOrder.findUnique({
      where: { id },
      include: {
        lineItems: { orderBy: { sortOrder: "asc" } },
        documents: {
          orderBy: { createdAt: "desc" },
          take: 1,
          select: {
            id: true,
            extractionStatus: true,
            structuredData: true,
          },
        },
      },
    });

    if (!existing) {
      return NextResponse.json(
        { error: "Purchase Order not found." },
        { status: 404 }
      );
    }

    // Strict ownership: only the PO's creator can submit or resubmit it
    if (existing.creatorId !== auth.user.id) {
      if (auth.user.role === "CREATOR_APPROVER") {
        return NextResponse.json(
          { error: "Forbidden: you can only submit Purchase Orders that you created." },
          { status: 403 }
        );
      }
      return NextResponse.json(
        { error: "Purchase Order not found." },
        { status: 404 }
      );
    }

    if (existing.status !== "DRAFT" && existing.status !== "REJECTED") {
      return NextResponse.json(
        {
          error: `Cannot submit a Purchase Order in ${existing.status} state.`,
        },
        { status: 409 }
      );
    }

    if (existing.lineItems.length === 0) {
      return NextResponse.json(
        { error: "Cannot submit a Purchase Order without line items." },
        { status: 400 }
      );
    }

    const docTotalNum = Number(existing.documentTotal.toString());
    const latestDoc = existing.documents[0] ?? null;
    const report = runPOValidationAndReconciliation(
      {
        poNumber: existing.poNumber,
        poDate: existing.poDate.toISOString().slice(0, 10),
        vendorName: existing.vendorName,
        vendorAddress: existing.vendorAddress,
        vendorGstin: existing.vendorGstin,
        subtotal: existing.subtotal ? Number(existing.subtotal.toString()) : null,
        taxAmount: existing.taxAmount ? Number(existing.taxAmount.toString()) : null,
        taxRate: existing.taxRate ? Number(existing.taxRate.toString()) : null,
        documentTotal: docTotalNum,
        lineItems: existing.lineItems.map((li) => ({
          sku: li.sku,
          description: li.description,
          quantity: li.quantity,
          unitPrice: Number(li.unitPrice.toString()),
          totalAmount: Number(li.totalAmount.toString()),
        })),
      },
      latestDoc
    );

    if (report.overallStatus === "FAIL") {
      await prisma.$transaction(
        async (tx) => {
          const failedRun = await tx.pOValidationRun.create({
            data: {
              purchaseOrderId: id,
              documentId: latestDoc?.id ?? null,
              triggeredById: auth.user.id,
              triggerType: "ON_SUBMIT",
              overallStatus: report.overallStatus,
              mathStatus: report.mathStatus,
              reconciliationStatus: report.reconciliationStatus,
              criticalCount: report.criticalCount,
              warningCount: report.warningCount,
              report: report as unknown as Prisma.InputJsonValue,
            },
          });

          await tx.purchaseOrder.update({
            where: { id },
            data: {
              lastValidationStatus: "FAIL",
              lastValidatedAt: new Date(),
            },
          });

          await tx.auditLog.create({
            data: {
              userId: auth.user.id,
              purchaseOrderId: id,
              action: "PO_VALIDATION_FAILED",
              entityType: "POValidationRun",
              entityId: failedRun.id,
              metadata: {
                poNumber: existing.poNumber,
                criticalCount: report.criticalCount,
                warningCount: report.warningCount,
                discrepancyCodes: report.discrepancies.map((d) => d.code),
              },
              ipAddress,
            },
          });
        },
        { maxWait: 10000, timeout: 15000 }
      );

      const firstCritical = report.discrepancies.find(
        (d) => d.severity === "FAIL"
      );
      logWarn(
        "api.pos.submit",
        "Submission blocked by critical validation failure",
        {
          poId: id,
          criticalCount: report.criticalCount,
        }
      );

      return NextResponse.json(
        {
          error:
            firstCritical?.message ||
            "Submission blocked due to critical mathematical or PDF reconciliation errors.",
          validationReport: report,
        },
        { status: 422 }
      );
    }

    const previousStatus = existing.status;
    const isResubmission = previousStatus === "REJECTED";
    const auditAction = isResubmission ? "PO_RESUBMITTED" : "PO_SUBMITTED";

    const didSubmit = await prisma.$transaction(
      async (tx) => {
        const result = await tx.purchaseOrder.updateMany({
          where: {
            id,
            status: { in: ["DRAFT", "REJECTED"] },
          },
          data: {
            status: "SUBMITTED",
            submittedAt: new Date(),
            rejectionReason: null,
            requiredApprovalLevels: 1,
            currentApprovalLevel: 1,
            financeStatus: "NOT_REQUIRED",
            lastValidationStatus: report.overallStatus,
            lastValidatedAt: new Date(),
          },
        });

        if (result.count === 0) {
          return false;
        }

        await tx.pOValidationRun.create({
          data: {
            purchaseOrderId: id,
            documentId: latestDoc?.id ?? null,
            triggeredById: auth.user.id,
            triggerType: "ON_SUBMIT",
            overallStatus: report.overallStatus,
            mathStatus: report.mathStatus,
            reconciliationStatus: report.reconciliationStatus,
            criticalCount: report.criticalCount,
            warningCount: report.warningCount,
            report: report as unknown as Prisma.InputJsonValue,
          },
        });

        await tx.auditLog.create({
          data: {
            userId: auth.user.id,
            purchaseOrderId: id,
            action: auditAction,
            entityType: "PurchaseOrder",
            entityId: id,
            metadata: {
              poNumber: existing.poNumber,
              previousStatus,
              newStatus: "SUBMITTED",
              isResubmission,
              validationStatus: report.overallStatus,
            },
            ipAddress,
          },
        });

        await notifyRoles(tx, {
          roles: APPROVER_ROLES,
          excludeUserIds: [auth.user.id],
          purchaseOrderId: id,
          type: "PO_SUBMITTED",
          title: isResubmission
            ? `PO ${existing.poNumber} resubmitted for approval`
            : `PO ${existing.poNumber} awaiting approval`,
          message: `${auth.user.name} ${isResubmission ? "resubmitted" : "submitted"} ${existing.poNumber} (${existing.vendorName}) for approval.`,
        });

        return true;
      },
      { maxWait: 10000, timeout: 15000 }
    );

    if (!didSubmit) {
      return NextResponse.json(
        { error: "Purchase Order state was already changed by another request." },
        { status: 409 }
      );
    }

    const updated = await prisma.purchaseOrder.findUnique({
      where: { id },
      include: {
        creator: { select: { id: true, name: true, email: true } },
        decidedBy: { select: { id: true, name: true, email: true } },
        lineItems: { orderBy: { sortOrder: "asc" } },
        documents: {
          orderBy: { createdAt: "desc" },
          include: {
            uploadedBy: { select: { id: true, name: true, email: true } },
          },
        },
        validationRuns: {
          orderBy: { createdAt: "desc" },
          take: 10,
          include: {
            triggeredBy: { select: { id: true, name: true, email: true } },
          },
        },
        auditLogs: {
          orderBy: { createdAt: "asc" },
          include: {
            user: {
              select: {
                id: true,
                name: true,
                email: true,
                role: { select: { name: true } },
              },
            },
          },
        },
      },
    });

    if (!updated) {
      return NextResponse.json(
        { error: "Purchase Order not found." },
        { status: 404 }
      );
    }

    logInfo("api.pos.submit", "Purchase order submitted", {
      poId: id,
      poNumber: existing.poNumber,
      isResubmission,
      userId: auth.user.id,
    });

    return NextResponse.json(
      { purchaseOrder: serializePO(updated), validationReport: report },
      { status: 200 }
    );
  } catch (err) {
    logError("api.pos.submit", "Failed to submit purchase order", err, {
      poId: id,
      userId: auth.user.id,
    });
    return NextResponse.json(
      { error: "Unable to submit purchase order." },
      { status: 500 }
    );
  }
}
