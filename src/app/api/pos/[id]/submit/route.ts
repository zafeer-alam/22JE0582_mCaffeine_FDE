import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getClientIp } from "@/lib/auth";
import { requirePermission } from "@/lib/rbac";
import {
  toPaise,
  totalsMatchWithinTolerance,
} from "@/lib/po-validation";
import { serializePO } from "@/lib/po-auth";
import { logError, logInfo } from "@/lib/logger";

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
      },
    });

    if (!existing) {
      return NextResponse.json(
        { error: "Purchase Order not found." },
        { status: 404 }
      );
    }

    if (auth.user.role === "PROCUREMENT" && existing.creatorId !== auth.user.id) {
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

    // Re-verify server-side mathematical integrity before submission
    let recomputedPaise = 0;
    for (const item of existing.lineItems) {
      const unitPaise = toPaise(item.unitPrice.toString());
      const expectedLinePaise = item.quantity * unitPaise;
      const storedLinePaise = toPaise(item.totalAmount.toString());
      if (Math.abs(expectedLinePaise - storedLinePaise) > 100) {
        return NextResponse.json(
          {
            error: `Line item math mismatch on "${item.description}". Please review and save before submitting.`,
          },
          { status: 422 }
        );
      }
      recomputedPaise += storedLinePaise;
    }

    const docTotalPaise = toPaise(existing.documentTotal.toString());
    if (!totalsMatchWithinTolerance(docTotalPaise, recomputedPaise)) {
      return NextResponse.json(
        {
          error:
            "Document total does not match the sum of line items (within ₹1.00 tolerance). Please fix the totals before submitting.",
        },
        { status: 422 }
      );
    }

    const previousStatus = existing.status;

    const updated = await prisma.$transaction(async (tx) => {
      const result = await tx.purchaseOrder.updateMany({
        where: {
          id,
          status: { in: ["DRAFT", "REJECTED"] },
        },
        data: {
          status: "SUBMITTED",
          submittedAt: new Date(),
          rejectionReason: null,
        },
      });

      if (result.count === 0) {
        return null;
      }

      await tx.auditLog.create({
        data: {
          userId: auth.user.id,
          purchaseOrderId: id,
          action: "PO_SUBMITTED",
          entityType: "PurchaseOrder",
          entityId: id,
          metadata: {
            poNumber: existing.poNumber,
            previousStatus,
            newStatus: "SUBMITTED",
          },
          ipAddress,
        },
      });

      return tx.purchaseOrder.findUnique({
        where: { id },
        include: {
          creator: { select: { id: true, name: true, email: true } },
          decidedBy: { select: { id: true, name: true, email: true } },
          lineItems: { orderBy: { sortOrder: "asc" } },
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
    });

    if (!updated) {
      return NextResponse.json(
        { error: "Purchase Order state was already changed by another request." },
        { status: 409 }
      );
    }

    logInfo("api.pos.submit", "Purchase order submitted", {
      poId: id,
      poNumber: existing.poNumber,
      userId: auth.user.id,
    });

    return NextResponse.json(
      { purchaseOrder: serializePO(updated) },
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
