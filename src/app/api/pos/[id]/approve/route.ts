import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getClientIp } from "@/lib/auth";
import { requirePermission } from "@/lib/rbac";
import { serializePO } from "@/lib/po-auth";
import { notifyUser } from "@/lib/approval-routing";
import { logError, logInfo, logWarn } from "@/lib/logger";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, context: RouteContext) {
  // Only APPROVER and CREATOR_APPROVER hold po:approve (ADMIN does not)
  const auth = await requirePermission(request, "po:approve");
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
        poNumber: true,
        creatorId: true,
        status: true,
      },
    });

    if (!existing) {
      return NextResponse.json(
        { error: "Purchase Order not found." },
        { status: 404 }
      );
    }

    // Strict separation of duties: nobody may approve a PO they created, whatever their roles
    if (existing.creatorId === auth.user.id) {
      logWarn("api.pos.approve", "Blocked self-approval attempt", {
        poId: id,
        userId: auth.user.id,
        role: auth.user.role,
      });
      return NextResponse.json(
        {
          error:
            "Forbidden: you cannot approve a Purchase Order that you created.",
        },
        { status: 403 }
      );
    }

    if (existing.status !== "SUBMITTED") {
      return NextResponse.json(
        {
          error:
            "Conflict: Purchase Order is not in SUBMITTED state or has already been processed.",
        },
        { status: 409 }
      );
    }

    const didApprove = await prisma.$transaction(
      async (tx) => {
        // Atomic conditional update ensures concurrent double-approve cannot both succeed
        const result = await tx.purchaseOrder.updateMany({
          where: {
            id,
            status: "SUBMITTED",
          },
          data: {
            status: "APPROVED",
            currentApprovalLevel: 0,
            decidedById: auth.user.id,
            decidedAt: new Date(),
          },
        });

        if (result.count === 0) {
          return false;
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

        await notifyUser(tx, {
          userId: existing.creatorId,
          purchaseOrderId: id,
          type: "PO_APPROVED_FINAL",
          title: `PO ${existing.poNumber} approved`,
          message: `${auth.user.name} approved ${existing.poNumber}.`,
        });

        return true;
      },
      { maxWait: 10000, timeout: 15000 }
    );

    if (!didApprove) {
      return NextResponse.json(
        {
          error:
            "Conflict: Purchase Order is not in SUBMITTED state or has already been processed.",
        },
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
