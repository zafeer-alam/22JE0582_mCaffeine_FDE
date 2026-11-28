import { NextRequest, NextResponse } from "next/server";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getClientIp } from "@/lib/auth";
import { requireAuth, requirePermission } from "@/lib/rbac";
import {
  calculateLineItems,
  createPOSchema,
  listPOQuerySchema,
  paiseToDecimalString,
  toPaise,
} from "@/lib/po-validation";
import { getVisiblePOWhere, serializePO } from "@/lib/po-auth";
import { logError, logInfo } from "@/lib/logger";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (!auth.ok) {
    return auth.response;
  }

  const sp = request.nextUrl.searchParams;
  const parsed = listPOQuerySchema.safeParse({
    page: sp.get("page") ?? undefined,
    limit: sp.get("limit") ?? undefined,
    status: sp.get("status") || undefined,
    search: sp.get("search") || undefined,
    fromDate: sp.get("fromDate") || undefined,
    toDate: sp.get("toDate") || undefined,
  });

  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Invalid query parameters.",
        details: parsed.error.flatten().fieldErrors,
      },
      { status: 400 }
    );
  }

  const { page, limit, status, search, fromDate, toDate } = parsed.data;
  const baseWhere = getVisiblePOWhere(auth.user);

  const filterClauses: Prisma.PurchaseOrderWhereInput[] = [baseWhere];
  if (status) {
    filterClauses.push({ status });
  }
  if (search) {
    filterClauses.push({
      OR: [
        { poNumber: { contains: search, mode: "insensitive" } },
        { vendorName: { contains: search, mode: "insensitive" } },
      ],
    });
  }
  if (fromDate || toDate) {
    filterClauses.push({
      poDate: {
        ...(fromDate ? { gte: new Date(`${fromDate}T00:00:00.000Z`) } : {}),
        ...(toDate ? { lte: new Date(`${toDate}T23:59:59.999Z`) } : {}),
      },
    });
  }

  const where: Prisma.PurchaseOrderWhereInput =
    filterClauses.length === 1 ? filterClauses[0] : { AND: filterClauses };

  try {
    const [total, items, grouped, approvedSum] = await Promise.all([
      prisma.purchaseOrder.count({ where }),
      prisma.purchaseOrder.findMany({
        where,
        orderBy: [{ createdAt: "desc" }],
        skip: (page - 1) * limit,
        take: limit,
        include: {
          creator: { select: { id: true, name: true, email: true } },
          decidedBy: { select: { id: true, name: true, email: true } },
          _count: { select: { lineItems: true } },
        },
      }),
      prisma.purchaseOrder.groupBy({
        by: ["status"],
        where: baseWhere,
        _count: { _all: true },
      }),
      prisma.purchaseOrder.aggregate({
        where: { AND: [baseWhere, { status: "APPROVED" }] },
        _sum: { documentTotal: true },
      }),
    ]);

    const statusCounts = {
      DRAFT: 0,
      SUBMITTED: 0,
      APPROVED: 0,
      REJECTED: 0,
    };
    let totalVisible = 0;
    for (const g of grouped) {
      statusCounts[g.status] = g._count._all;
      totalVisible += g._count._all;
    }

    return NextResponse.json(
      {
        items: items.map((po) => ({
          ...serializePO(po),
          lineItemCount: po._count.lineItems,
        })),
        pagination: {
          page,
          limit,
          total,
          totalPages: Math.max(1, Math.ceil(total / limit)),
        },
        summary: {
          total: totalVisible,
          draft: statusCounts.DRAFT,
          submitted: statusCounts.SUBMITTED,
          approved: statusCounts.APPROVED,
          rejected: statusCounts.REJECTED,
          approvedValue: Number(approvedSum._sum.documentTotal?.toString() ?? "0"),
        },
      },
      { status: 200 }
    );
  } catch (err) {
    logError("api.pos.list", "Failed to list purchase orders", err, {
      userId: auth.user.id,
    });
    return NextResponse.json(
      { error: "Unable to load purchase orders." },
      { status: 500 }
    );
  }
}

export async function POST(request: NextRequest) {
  const auth = await requirePermission(request, "po:create");
  if (!auth.ok) {
    return auth.response;
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return NextResponse.json(
      { error: "Invalid JSON request body." },
      { status: 400 }
    );
  }

  const parsed = createPOSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Validation failed.",
        details: parsed.error.flatten(),
      },
      { status: 400 }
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
  const documentTotalPaise = toPaise(documentTotal);
  const documentTotalDecimal = paiseToDecimalString(documentTotalPaise);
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
  const ipAddress = getClientIp(request);

  try {
    const created = await prisma.$transaction(async (tx) => {
      const po = await tx.purchaseOrder.create({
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
          status: "DRAFT",
          extractionMethod: "MANUAL",
          creatorId: auth.user.id,
          lineItems: {
            create: calc.items.map((item) => ({
              sku: item.sku,
              description: item.description,
              quantity: item.quantity,
              unitPrice: item.unitPriceDecimal,
              totalAmount: item.totalAmountDecimal,
              sortOrder: item.sortOrder,
            })),
          },
        },
        include: {
          creator: { select: { id: true, name: true, email: true } },
          lineItems: { orderBy: { sortOrder: "asc" } },
        },
      });

      await tx.auditLog.create({
        data: {
          userId: auth.user.id,
          purchaseOrderId: po.id,
          action: "PO_CREATED",
          entityType: "PurchaseOrder",
          entityId: po.id,
          metadata: {
            poNumber: po.poNumber,
            vendorName: po.vendorName,
            documentTotal: documentTotalDecimal,
            calculatedTotal: calc.calculatedTotalDecimal,
            lineItemCount: calc.items.length,
          },
          ipAddress,
        },
      });

      return po;
    }, { maxWait: 10000, timeout: 15000 });

    logInfo("api.pos.create", "Purchase order created", {
      poId: created.id,
      poNumber: created.poNumber,
      userId: auth.user.id,
    });

    return NextResponse.json(
      { purchaseOrder: serializePO(created) },
      { status: 201 }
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

    logError("api.pos.create", "Failed to create purchase order", err, {
      userId: auth.user.id,
    });
    return NextResponse.json(
      { error: "Unable to create purchase order." },
      { status: 500 }
    );
  }
}
