import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getClientIp } from "@/lib/auth";
import { requirePermission } from "@/lib/rbac";
import { rejectPOSchema } from "@/lib/po-validation";
import { serializePO } from "@/lib/po-auth";
import { notifyUser } from "@/lib/approval-routing";
import { logError, logInfo, logWarn } from "@/lib/logger";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

export async function POST(request: NextRequest, context: RouteContext) {
  const auth = await requirePermission(request, "po:reject");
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

  const parsed = rejectPOSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Rejection reason is required.",
        details: parsed.error.flatten().fieldErrors,
      },
      { status: 400 }
    );
  }

  const { reason } = parsed.data;
  const ipAddress = getClientIp(request);

  try {
    const existing = await prisma.purchaseOrder.findUnique({
      where: { id },
      select: {
        id: true,
        poNumber: true,
        creatorId: true,
        status: true,
        currentApprovalLevel: true,
      },
    });

    if (!existing) {
      return NextResponse.json(
        { error: "Purchase Order not found." },
        { status: 404 }
      );
    }

    if (existing.creatorId === auth.user.id) {
      logWarn("api.pos.reject", "Blocked self-rejection attempt", {
        poId: id,
        userId: auth.user.id,
        role: auth.user.role,
      });
      return NextResponse.json(
        {
          error:
            "Forbidden: you cannot reject a Purchase Order that you created.",
        },
        { status: 403 }
      );
    }

    const activeLevel = Math.max(1, existing.currentApprovalLevel || 1);

    const didReject = await prisma.$transaction(
      async (tx) => {
        const result = await tx.purchaseOrder.updateMany({
          where: {
            id,
            status: "SUBMITTED",
          },
          data: {
            status: "REJECTED",
            currentApprovalLevel: 0,
            rejectionReason: reason,
            decidedById: auth.user.id,
            decidedAt: new Date(),
          },
        });

        if (result.count === 0) {
          return false;
        }

        await tx.pOApprovalStep.updateMany({
          where: { purchaseOrderId: id, level: activeLevel },
          data: {
            status: "REJECTED",
            decidedById: auth.user.id,
            decidedAt: new Date(),
            remark: reason,
          },
        });

        await tx.auditLog.create({
          data: {
            userId: auth.user.id,
            purchaseOrderId: id,
            action: "PO_REJECTED",
            entityType: "PurchaseOrder",
            entityId: id,
            metadata: {
              poNumber: existing.poNumber,
              level: activeLevel,
              previousStatus: "SUBMITTED",
              newStatus: "REJECTED",
              reason,
            },
            ipAddress,
          },
        });

        await notifyUser(tx, {
          userId: existing.creatorId,
          purchaseOrderId: id,
          type: "PO_REJECTED",
          title: `PO ${existing.poNumber} rejected`,
          message: `${auth.user.name} rejected ${existing.poNumber} at L${activeLevel}: ${reason}`,
        });

        return true;
      },
      { maxWait: 10000, timeout: 15000 }
    );

    if (!didReject) {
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

    logInfo("api.pos.reject", "Purchase order rejected", {
      poId: id,
      poNumber: existing.poNumber,
      level: activeLevel,
      approverId: auth.user.id,
    });

    return NextResponse.json(
      { purchaseOrder: serializePO(updated) },
      { status: 200 }
    );
  } catch (err) {
    logError("api.pos.reject", "Failed to reject purchase order", err, {
      poId: id,
      userId: auth.user.id,
    });
    return NextResponse.json(
      { error: "Unable to reject purchase order." },
      { status: 500 }
    );
  }
}
