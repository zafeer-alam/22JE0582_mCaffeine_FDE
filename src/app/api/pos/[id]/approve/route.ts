import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { getClientIp } from "@/lib/auth";
import { requirePermission } from "@/lib/rbac";
import { serializePO } from "@/lib/po-auth";
import { notifyRoles, notifyUser } from "@/lib/approval-routing";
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
      include: {
        approvalSteps: { orderBy: { level: "asc" } },
      },
    });

    if (!existing) {
      return NextResponse.json(
        { error: "Purchase Order not found." },
        { status: 404 }
      );
    }

    // Strict separation of duties: nobody may approve a PO they created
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

    const activeLevel = Math.max(1, existing.currentApprovalLevel || 1);
    const totalLevels = Math.max(1, existing.requiredApprovalLevels || 1);

    // L2 requires ADMIN and must be a different approver than L1
    if (activeLevel === 2) {
      if (auth.user.role !== "ADMIN") {
        return NextResponse.json(
          {
            error:
              "Forbidden: Level 2 (high-value) approval requires ADMIN role.",
          },
          { status: 403 }
        );
      }
      const l1Step = existing.approvalSteps.find((s) => s.level === 1);
      if (l1Step?.decidedById && l1Step.decidedById === auth.user.id) {
        return NextResponse.json(
          {
            error:
              "Forbidden: the same user cannot approve both Level 1 and Level 2.",
          },
          { status: 403 }
        );
      }
    }

    const isFinalStep = activeLevel >= totalLevels;

    const didAdvance = await prisma.$transaction(
      async (tx) => {
        // Atomic conditional update prevents concurrent double-approval at the same level
        const result = await tx.purchaseOrder.updateMany({
          where: {
            id,
            status: "SUBMITTED",
            currentApprovalLevel: existing.currentApprovalLevel,
          },
          data: isFinalStep
            ? {
                status: "APPROVED",
                decidedById: auth.user.id,
                decidedAt: new Date(),
              }
            : {
                currentApprovalLevel: activeLevel + 1,
              },
        });

        if (result.count === 0) {
          return false;
        }

        await tx.pOApprovalStep.updateMany({
          where: { purchaseOrderId: id, level: activeLevel },
          data: {
            status: "APPROVED",
            decidedById: auth.user.id,
            decidedAt: new Date(),
          },
        });

        await tx.auditLog.create({
          data: {
            userId: auth.user.id,
            purchaseOrderId: id,
            action: isFinalStep ? "PO_APPROVED" : "PO_APPROVED_L1",
            entityType: "PurchaseOrder",
            entityId: id,
            metadata: {
              poNumber: existing.poNumber,
              level: activeLevel,
              requiredApprovalLevels: totalLevels,
              previousStatus: "SUBMITTED",
              newStatus: isFinalStep ? "APPROVED" : "SUBMITTED",
            },
            ipAddress,
          },
        });

        if (isFinalStep) {
          await notifyUser(tx, {
            userId: existing.creatorId,
            purchaseOrderId: id,
            type: "PO_APPROVED_FINAL",
            title: `PO ${existing.poNumber} approved`,
            message: `${auth.user.name} gave final approval (L${activeLevel}) to ${existing.poNumber}.`,
          });
        } else {
          await notifyUser(tx, {
            userId: existing.creatorId,
            purchaseOrderId: id,
            type: "PO_APPROVED_L1",
            title: `PO ${existing.poNumber} passed L1 approval`,
            message: `${auth.user.name} approved Level 1 for ${existing.poNumber}. Now awaiting Level 2 (Admin) approval.`,
          });

          await notifyRoles(tx, {
            roles: ["ADMIN"],
            excludeUserIds: [existing.creatorId, auth.user.id],
            purchaseOrderId: id,
            type: "PO_APPROVED_L1",
            title: `High-value PO ${existing.poNumber} awaiting L2 approval`,
            message: `${existing.poNumber} passed L1 approval and requires final Level 2 Admin approval.`,
          });
        }

        return true;
      },
      { maxWait: 10000, timeout: 15000 }
    );

    if (!didAdvance) {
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

    logInfo("api.pos.approve", "Purchase order approval step completed", {
      poId: id,
      poNumber: existing.poNumber,
      level: activeLevel,
      isFinalStep,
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
