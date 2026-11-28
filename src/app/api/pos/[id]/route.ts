import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getClientIp } from "@/lib/auth";
import { requireAuth } from "@/lib/rbac";
import {
  calculateLineItems,
  paiseToDecimalString,
  toPaise,
  updatePOSchema,
} from "@/lib/po-validation";
import {
  canDeletePO,
  canEditPO,
  canViewPO,
  serializePO,
} from "@/lib/po-auth";
import { logError, logInfo } from "@/lib/logger";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(request: NextRequest, context: RouteContext) {
  const auth = await requireAuth(request);
  if (!auth.ok) {
    return auth.response;
  }

  const { id } = await context.params;

  try {
    const po = await prisma.purchaseOrder.findUnique({
      where: { id },
      include: {
        creator: { select: { id: true, name: true, email: true } },
        decidedBy: { select: { id: true, name: true, email: true } },
        financeReviewedBy: { select: { id: true, name: true, email: true } },
        lineItems: { orderBy: { sortOrder: "asc" } },
        approvalSteps: {
          orderBy: { level: "asc" },
          include: {
            decidedBy: { select: { id: true, name: true, email: true } },
          },
        },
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

    if (!po || !canViewPO(auth.user, po)) {
      return NextResponse.json(
        { error: "Purchase Order not found." },
        { status: 404 }
      );
    }

    return NextResponse.json(
      { purchaseOrder: serializePO(po) },
      { status: 200 }
    );
  } catch (err) {
    logError("api.pos.detail", "Failed to load purchase order", err, {
      poId: id,
      userId: auth.user.id,
    });
    return NextResponse.json(
      { error: "Unable to load purchase order." },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest, context: RouteContext) {
  const auth = await requireAuth(request);
  if (!auth.ok) {
    return auth.response;
  }

  const { id } = await context.params;

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body." },
      { status: 400 }
    );
  }

  const parsed = updatePOSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Validation failed.",
        details: parsed.error.flatten(),
      },
      { status: 400 }
    );
  }

  const ipAddress = getClientIp(request);

  try {
    const existing = await prisma.purchaseOrder.findUnique({
      where: { id },
      select: {
        id: true,
        creatorId: true,
        status: true,
        poNumber: true,
        lastValidationStatus: true,
      },
    });

    if (!existing) {
      return NextResponse.json(
        { error: "Purchase Order not found." },
        { status: 404 }
      );
    }

    const editCheck = canEditPO(auth.user, existing);
    if (!editCheck.allowed) {
      return NextResponse.json(
        { error: editCheck.reason },
        { status: editCheck.httpStatus ?? 403 }
      );
    }

    const {
      poNumber,
      poDate,
      vendorName,
      vendorAddress,
      vendorGstin,
      subtotal,
      taxRate,
      taxAmount,
      documentTotal,
      lineItems,
    } = parsed.data;
    const calc = calculateLineItems(lineItems);
    const documentTotalDecimal = paiseToDecimalString(toPaise(documentTotal));
    const subtotalDecimal =
      subtotal !== null && subtotal !== undefined
        ? paiseToDecimalString(toPaise(subtotal))
        : null;
    const taxAmountDecimal =
      taxAmount !== null && taxAmount !== undefined
        ? paiseToDecimalString(toPaise(taxAmount))
        : null;
    const taxRateDecimal =
      taxRate !== null && taxRate !== undefined ? taxRate.toFixed(2) : null;

    const didUpdate = await prisma.$transaction(
      async (tx) => {
        // Re-verify mutable status inside transaction to prevent concurrent submit race
        const lockCheck = await tx.purchaseOrder.updateMany({
          where: {
            id,
            status: { in: ["DRAFT", "REJECTED"] },
          },
          data: {
            poNumber,
            poDate: new Date(`${poDate}T00:00:00.000Z`),
            vendorName,
            vendorAddress: vendorAddress || null,
            vendorGstin: vendorGstin || null,
            subtotal: subtotalDecimal,
            taxRate: taxRateDecimal,
            taxAmount: taxAmountDecimal,
            documentTotal: documentTotalDecimal,
            calculatedTotal: calc.calculatedTotalDecimal,
          },
        });

        if (lockCheck.count === 0) {
          return false;
        }

        await tx.pOLineItem.deleteMany({ where: { purchaseOrderId: id } });
        await tx.pOLineItem.createMany({
          data: calc.items.map((item) => ({
            purchaseOrderId: id,
            sku: item.sku,
            description: item.description,
            quantity: item.quantity,
            unitPrice: item.unitPriceDecimal,
            totalAmount: item.totalAmountDecimal,
            sortOrder: item.sortOrder,
          })),
        });

        const auditEntries: Prisma.AuditLogCreateManyInput[] = [
          {
            userId: auth.user.id,
            purchaseOrderId: id,
            action: "PO_UPDATED",
            entityType: "PurchaseOrder",
            entityId: id,
            metadata: {
              poNumber,
              vendorName,
              documentTotal: documentTotalDecimal,
              calculatedTotal: calc.calculatedTotalDecimal,
              lineItemCount: calc.items.length,
            },
            ipAddress,
          },
        ];

        if (
          existing.lastValidationStatus === "FAIL" ||
          existing.lastValidationStatus === "WARNING"
        ) {
          auditEntries.push({
            userId: auth.user.id,
            purchaseOrderId: id,
            action: "PO_MANUAL_CORRECTION",
            entityType: "PurchaseOrder",
            entityId: id,
            metadata: {
              poNumber,
              priorValidationStatus: existing.lastValidationStatus,
              documentTotal: documentTotalDecimal,
              calculatedTotal: calc.calculatedTotalDecimal,
            },
            ipAddress,
          });
        }

        await tx.auditLog.createMany({ data: auditEntries });
        return true;
      },
      { maxWait: 10000, timeout: 15000 }
    );

    if (!didUpdate) {
      return NextResponse.json(
        { error: "Purchase Order is no longer editable." },
        { status: 409 }
      );
    }

    const updated = await prisma.purchaseOrder.findUnique({
      where: { id },
      include: {
        creator: { select: { id: true, name: true, email: true } },
        decidedBy: { select: { id: true, name: true, email: true } },
        financeReviewedBy: { select: { id: true, name: true, email: true } },
        lineItems: { orderBy: { sortOrder: "asc" } },
        approvalSteps: {
          orderBy: { level: "asc" },
          include: {
            decidedBy: { select: { id: true, name: true, email: true } },
          },
        },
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

    logInfo("api.pos.update", "Purchase order updated", {
      poId: id,
      userId: auth.user.id,
    });

    return NextResponse.json(
      { purchaseOrder: serializePO(updated) },
      { status: 200 }
    );
  } catch (err) {
    if (
      err instanceof Prisma.PrismaClientKnownRequestError &&
      err.code === "P2002"
    ) {
      return NextResponse.json(
        { error: "A Purchase Order with this PO number already exists." },
        { status: 409 }
      );
    }

    logError("api.pos.update", "Failed to update purchase order", err, {
      poId: id,
      userId: auth.user.id,
    });
    return NextResponse.json(
      { error: "Unable to update purchase order." },
      { status: 500 }
    );
  }
}

export async function DELETE(request: NextRequest, context: RouteContext) {
  const auth = await requireAuth(request);
  if (!auth.ok) {
    return auth.response;
  }

  const { id } = await context.params;
  const ipAddress = getClientIp(request);

  try {
    const existing = await prisma.purchaseOrder.findUnique({
      where: { id },
      select: {
        id: true,
        creatorId: true,
        status: true,
        poNumber: true,
        vendorName: true,
      },
    });

    if (!existing) {
      return NextResponse.json(
        { error: "Purchase Order not found." },
        { status: 404 }
      );
    }

    const delCheck = canDeletePO(auth.user, existing);
    if (!delCheck.allowed) {
      return NextResponse.json(
        { error: delCheck.reason },
        { status: delCheck.httpStatus ?? 403 }
      );
    }

    const deleted = await prisma.$transaction(async (tx) => {
      const result = await tx.purchaseOrder.deleteMany({
        where: { id, status: "DRAFT" },
      });
      if (result.count === 0) {
        return false;
      }

      await tx.auditLog.create({
        data: {
          userId: auth.user.id,
          purchaseOrderId: null,
          action: "PO_DELETED",
          entityType: "PurchaseOrder",
          entityId: existing.id,
          metadata: {
            poNumber: existing.poNumber,
            vendorName: existing.vendorName,
          },
          ipAddress,
        },
      });

      return true;
    });

    if (!deleted) {
      return NextResponse.json(
        { error: "Only DRAFT Purchase Orders can be deleted." },
        { status: 409 }
      );
    }

    logInfo("api.pos.delete", "Draft purchase order deleted", {
      poId: id,
      poNumber: existing.poNumber,
      userId: auth.user.id,
    });

    return NextResponse.json(
      { status: "OK", message: "Purchase Order deleted." },
      { status: 200 }
    );
  } catch (err) {
    logError("api.pos.delete", "Failed to delete purchase order", err, {
      poId: id,
      userId: auth.user.id,
    });
    return NextResponse.json(
      { error: "Unable to delete purchase order." },
      { status: 500 }
    );
  }
}
