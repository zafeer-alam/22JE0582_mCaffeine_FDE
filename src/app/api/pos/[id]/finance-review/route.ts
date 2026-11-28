import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getClientIp } from "@/lib/auth";
import { requirePermission } from "@/lib/rbac";
import { serializePO } from "@/lib/po-auth";
import { notifyRoles, notifyUser } from "@/lib/approval-routing";
import { logError, logInfo } from "@/lib/logger";

export const dynamic = "force-dynamic";

type RouteContext = { params: Promise<{ id: string }> };

const financeReviewSchema = z
  .object({
    decision: z.enum(["VERIFIED", "REJECTED"]),
    gstVerified: z.boolean(),
    notes: z.string().trim().max(1000).optional(),
  })
  .refine(
    (data) =>
      data.decision !== "REJECTED" || (data.notes && data.notes.length >= 3),
    {
      message: "Finance rejection notes are required (at least 3 characters).",
      path: ["notes"],
    }
  );

export async function POST(request: NextRequest, context: RouteContext) {
  const auth = await requirePermission(request, "finance:review");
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

  const parsed = financeReviewSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: parsed.error.issues[0]?.message || "Validation failed.",
        details: parsed.error.flatten().fieldErrors,
      },
      { status: 400 }
    );
  }

  const { decision, gstVerified, notes } = parsed.data;
  const ipAddress = getClientIp(request);

  try {
    const existing = await prisma.purchaseOrder.findUnique({
      where: { id },
      select: {
        id: true,
        poNumber: true,
        status: true,
        creatorId: true,
        financeStatus: true,
      },
    });

    if (!existing) {
      return NextResponse.json(
        { error: "Purchase Order not found." },
        { status: 404 }
      );
    }

    if (existing.status === "DRAFT") {
      return NextResponse.json(
        { error: "Cannot perform finance review on a DRAFT Purchase Order." },
        { status: 409 }
      );
    }

    if (existing.status === "APPROVED" && decision === "REJECTED") {
      return NextResponse.json(
        { error: "Cannot reject a finalized APPROVED Purchase Order." },
        { status: 409 }
      );
    }

    await prisma.$transaction(
      async (tx) => {
        const shouldRejectPO =
          decision === "REJECTED" && existing.status === "SUBMITTED";

        await tx.purchaseOrder.update({
          where: { id },
          data: {
            financeStatus: decision,
            gstVerified,
            financeNotes: notes || null,
            financeReviewedById: auth.user.id,
            financeReviewedAt: new Date(),
            ...(shouldRejectPO
              ? {
                  status: "REJECTED",
                  currentApprovalLevel: 0,
                  rejectionReason: `Finance Review: ${notes}`,
                  decidedById: auth.user.id,
                  decidedAt: new Date(),
                }
              : {}),
          },
        });

        await tx.auditLog.create({
          data: {
            userId: auth.user.id,
            purchaseOrderId: id,
            action:
              decision === "VERIFIED" ? "FINANCE_VERIFIED" : "FINANCE_REJECTED",
            entityType: "PurchaseOrder",
            entityId: id,
            metadata: {
              poNumber: existing.poNumber,
              decision,
              gstVerified,
              notes: notes || null,
            },
            ipAddress,
          },
        });

        await notifyUser(tx, {
          userId: existing.creatorId,
          purchaseOrderId: id,
          type:
            decision === "VERIFIED" ? "FINANCE_VERIFIED" : "FINANCE_REJECTED",
          title:
            decision === "VERIFIED"
              ? `Finance verified ${existing.poNumber}`
              : `Finance rejected ${existing.poNumber}`,
          message:
            decision === "VERIFIED"
              ? `${auth.user.name} completed finance & GST review for ${existing.poNumber}.`
              : `${auth.user.name} rejected ${existing.poNumber} during finance review: ${notes}`,
        });

        if (decision === "VERIFIED" && existing.status === "SUBMITTED") {
          await notifyRoles(tx, {
            roles: ["APPROVER"],
            excludeUserIds: [existing.creatorId, auth.user.id],
            purchaseOrderId: id,
            type: "FINANCE_VERIFIED",
            title: `Finance cleared ${existing.poNumber}`,
            message: `${existing.poNumber} passed finance & GST verification and is ready for approval.`,
          });
        }
      },
      { maxWait: 10000, timeout: 15000 }
    );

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

    logInfo("api.pos.financeReview", "Finance review recorded", {
      poId: id,
      decision,
      gstVerified,
      reviewerId: auth.user.id,
    });

    return NextResponse.json(
      { purchaseOrder: serializePO(updated) },
      { status: 200 }
    );
  } catch (err) {
    logError("api.pos.financeReview", "Failed to record finance review", err, {
      poId: id,
      userId: auth.user.id,
    });
    return NextResponse.json(
      { error: "Unable to complete finance review." },
      { status: 500 }
    );
  }
}
