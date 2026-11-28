import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getClientIp } from "@/lib/auth";
import { requirePermission } from "@/lib/rbac";
import { serializePO } from "@/lib/po-auth";
import { logError, logInfo, logWarn } from "@/lib/logger";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, context: RouteContext) {
  const auth = await requirePermission(request, "po:approve");
  if (!auth.ok) {
    return auth.response;
  }

  const { id } = await context.params;
  const ipAddress = getClientIp(request);

  try {
    const existing = await prisma.purchaseOrder.findUnique({
      where: { id },
      select: { id: true, poNumber: true, creatorId: true, status: true },
    });

    if (!existing) {
      return NextResponse.json(
        { error: "Purchase Order not found." },
        { status: 404 }
      );
    }

    // Strict separation of duties: nobody may approve a PO they created (even ADMIN)
    if (existing.creatorId === auth.user.id) {
      logWarn("api.pos.approve", "Blocked self-approval attempt", {
        poId: id,
        userId: auth.user.id,
        role: auth.user.role,
      });
      return NextResponse.json(
        { error: "Forbidden: you cannot approve a Purchase Order that you created." },
        { status: 403 }
      );
    }

    // Atomic conditional update prevents double-approval race conditions
    const updated = await prisma.$transaction(async (tx) => {
      const result = await tx.purchaseOrder.updateMany({
        where: {
          id,
          status: "SUBMITTED",
        },
        data: {
          status: "APPROVED",
          decidedById: auth.user.id,
          decidedAt: new Date(),
        },
      });

      if (result.count === 0) {
        return null;
      }

      await tx.auditLog.create({
        data: {
          userId: auth.user.id,
          purchaseOrderId: id,
          action: "PO_APPROVED",
          entityType: "PurchaseOrder",
          entityId: id,
          metadata: {
            poNumber: existing.poNumber,
            previousStatus: "SUBMITTED",
            newStatus: "APPROVED",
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
        {
          error:
            "Conflict: Purchase Order is not in SUBMITTED state or has already been processed.",
        },
        { status: 409 }
      );
    }

    logInfo("api.pos.approve", "Purchase order approved", {
      poId: id,
      poNumber: existing.poNumber,
      approverId: auth.user.id,
    });

    return NextResponse.json(
      { purchaseOrder: serializePO(updated) },
      { status: 200 }
    );
  } catch (err) {
    logError("api.pos.approve", "Failed to approve purchase order", err, {
      poId: id,
      userId: auth.user.id,
    });
    return NextResponse.json(
      { error: "Unable to approve purchase order." },
      { status: 500 }
    );
  }
}
