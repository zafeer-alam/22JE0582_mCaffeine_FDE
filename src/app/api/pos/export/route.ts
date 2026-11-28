import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { getClientIp } from "@/lib/auth";
import { requireAuth } from "@/lib/rbac";
import { getVisiblePOWhere } from "@/lib/po-auth";
import { buildPOExportCsv, type ExportPORow } from "@/lib/analytics";
import { checkRateLimit } from "@/lib/rate-limit";
import { logError, logInfo } from "@/lib/logger";

export const dynamic = "force-dynamic";

const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/;

const exportQuerySchema = z.object({
  format: z.enum(["csv", "json"]).default("csv"),
  fromDate: z.string().regex(isoDateRegex).optional(),
  toDate: z.string().regex(isoDateRegex).optional(),
  status: z.enum(["DRAFT", "SUBMITTED", "APPROVED", "REJECTED"]).optional(),
  vendor: z.string().trim().max(100).optional(),
  search: z.string().trim().max(100).optional(),
});

export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (!auth.ok) {
    return auth.response;
  }

  // Rate limit exports (25 per minute per user)
  const rl = checkRateLimit(`export:${auth.user.id}`, 25, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many export requests. Please wait a moment and try again." },
      {
        status: 429,
        headers: { "Retry-After": String(rl.retryAfterSeconds) },
      }
    );
  }

  const sp = request.nextUrl.searchParams;
  const parsed = exportQuerySchema.safeParse({
    format: sp.get("format") || "csv",
    fromDate: sp.get("fromDate") || undefined,
    toDate: sp.get("toDate") || undefined,
    status: sp.get("status") || undefined,
    vendor: sp.get("vendor") || undefined,
    search: sp.get("search") || undefined,
  });

  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Invalid export query parameters.",
        details: parsed.error.flatten().fieldErrors,
      },
      { status: 400 }
    );
  }

  const { format, fromDate, toDate, status, vendor, search } = parsed.data;

  // Strictly enforce role-scoped visibility so users can ONLY export authorized POs
  const clauses: Prisma.PurchaseOrderWhereInput[] = [
    getVisiblePOWhere(auth.user),
  ];

  if (status) clauses.push({ status });
  if (vendor) {
    clauses.push({ vendorName: { contains: vendor, mode: "insensitive" } });
  }
  if (search) {
    clauses.push({
      OR: [
        { poNumber: { contains: search, mode: "insensitive" } },
        { vendorName: { contains: search, mode: "insensitive" } },
      ],
    });
  }
  if (fromDate || toDate) {
    clauses.push({
      poDate: {
        ...(fromDate ? { gte: new Date(`${fromDate}T00:00:00.000Z`) } : {}),
        ...(toDate ? { lte: new Date(`${toDate}T23:59:59.999Z`) } : {}),
      },
    });
  }

  const where: Prisma.PurchaseOrderWhereInput =
    clauses.length === 1 ? clauses[0] : { AND: clauses };

  try {
    const records = await prisma.purchaseOrder.findMany({
      where,
      orderBy: [{ poDate: "desc" }, { createdAt: "desc" }],
      take: 2000,
      include: {
        creator: { select: { name: true } },
        decidedBy: { select: { name: true } },
      },
    });

    const rows: ExportPORow[] = records.map((po) => ({
      poNumber: po.poNumber,
      poDate: po.poDate,
      vendorName: po.vendorName,
      vendorGstin: po.vendorGstin,
      status: po.status,
      requiredApprovalLevels: po.requiredApprovalLevels,
      currentApprovalLevel: po.currentApprovalLevel,
      financeStatus: po.financeStatus,
      gstVerified: po.gstVerified,
      subtotal: po.subtotal ? Number(po.subtotal.toString()) : null,
      taxAmount: po.taxAmount ? Number(po.taxAmount.toString()) : null,
      documentTotal: Number(po.documentTotal.toString()),
      calculatedTotal: Number(po.calculatedTotal.toString()),
      creatorName: po.creator?.name ?? "",
      deciderName: po.decidedBy?.name ?? "",
      createdAt: po.createdAt,
    }));

    const dateStamp = new Date().toISOString().slice(0, 10);

    await prisma.auditLog
      .create({
        data: {
          userId: auth.user.id,
          action: "PO_EXPORTED",
          entityType: "PurchaseOrder",
          metadata: {
            format,
            rowCount: rows.length,
            filters: { fromDate, toDate, status, vendor, search },
          },
          ipAddress: getClientIp(request),
        },
      })
      .catch((err) => logError("api.pos.export", "Audit log write failed", err));

    logInfo("api.pos.export", "PO report exported", {
      userId: auth.user.id,
      role: auth.user.role,
      format,
      rowCount: rows.length,
    });

    if (format === "json") {
      return new NextResponse(
        JSON.stringify(
          {
            exportedAt: new Date().toISOString(),
            exportedBy: { name: auth.user.name, role: auth.user.role },
            rowCount: rows.length,
            items: rows.map((r) => ({
              ...r,
              poDate: r.poDate.toISOString().slice(0, 10),
              createdAt: r.createdAt.toISOString(),
            })),
          },
          null,
          2
        ),
        {
          status: 200,
          headers: {
            "Content-Type": "application/json; charset=utf-8",
            "Content-Disposition": `attachment; filename="purchase-orders-${dateStamp}.json"`,
            "Cache-Control": "no-store",
          },
        }
      );
    }

    const csv = buildPOExportCsv(rows);
    return new NextResponse(csv, {
      status: 200,
      headers: {
        "Content-Type": "text/csv; charset=utf-8",
        "Content-Disposition": `attachment; filename="purchase-orders-${dateStamp}.csv"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (err) {
    logError("api.pos.export", "Failed to export purchase orders", err, {
      userId: auth.user.id,
    });
    return NextResponse.json(
      { error: "Unable to export purchase orders." },
      { status: 500 }
    );
  }
}
