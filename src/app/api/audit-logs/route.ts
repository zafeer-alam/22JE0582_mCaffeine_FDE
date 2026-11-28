import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requirePermission } from "@/lib/rbac";
import { logError } from "@/lib/logger";

export const dynamic = "force-dynamic";

const querySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(25),
  action: z.string().trim().max(64).optional(),
  purchaseOrderId: z.string().trim().max(64).optional(),
});

export async function GET(request: NextRequest) {
  const auth = await requirePermission(request, "audit:read");
  if (!auth.ok) {
    return auth.response;
  }

  const sp = request.nextUrl.searchParams;
  const parsed = querySchema.safeParse({
    page: sp.get("page") ?? undefined,
    limit: sp.get("limit") ?? undefined,
    action: sp.get("action") || undefined,
    purchaseOrderId: sp.get("purchaseOrderId") || undefined,
  });

  if (!parsed.success) {
    return NextResponse.json(
      { error: "Invalid audit query parameters." },
      { status: 400 }
    );
  }

  const { page, limit, action, purchaseOrderId } = parsed.data;
  const where: Prisma.AuditLogWhereInput = {};
  if (action) where.action = action;
  if (purchaseOrderId) where.purchaseOrderId = purchaseOrderId;

  try {
    const [total, items] = await Promise.all([
      prisma.auditLog.count({ where }),
      prisma.auditLog.findMany({
        where,
        orderBy: { createdAt: "desc" },
        skip: (page - 1) * limit,
        take: limit,
        include: {
          user: {
            select: {
              id: true,
              name: true,
              email: true,
              role: { select: { name: true } },
            },
          },
          purchaseOrder: {
            select: { id: true, poNumber: true, status: true },
          },
        },
      }),
    ]);

    return NextResponse.json(
      {
        items: items.map((log) => ({
          id: log.id,
          action: log.action,
          entityType: log.entityType,
          entityId: log.entityId,
          metadata: log.metadata,
          ipAddress: log.ipAddress,
          createdAt: log.createdAt.toISOString(),
          actor: log.user
            ? {
                id: log.user.id,
                name: log.user.name,
                email: log.user.email,
                role: log.user.role.name,
              }
            : null,
          purchaseOrder: log.purchaseOrder,
        })),
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / limit)),
        },
      },
      { status: 200 }
    );
  } catch (err) {
    logError("api.auditLogs.list", "Failed to load audit logs", err, {
      userId: auth.user.id,
    });
    return NextResponse.json(
      { error: "Unable to load audit logs." },
      { status: 500 }
    );
  }
}
