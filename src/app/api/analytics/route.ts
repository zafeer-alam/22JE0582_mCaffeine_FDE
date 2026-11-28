import { NextRequest, NextResponse } from "next/server";
import type { Prisma } from "@prisma/client";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/rbac";
import { getVisiblePOWhere } from "@/lib/po-auth";
import { computePOAnalytics } from "@/lib/analytics";
import { logError } from "@/lib/logger";

export const dynamic = "force-dynamic";

const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/;

const analyticsQuerySchema = z.object({
  fromDate: z.string().regex(isoDateRegex).optional(),
  toDate: z.string().regex(isoDateRegex).optional(),
  status: z.enum(["DRAFT", "SUBMITTED", "APPROVED", "REJECTED"]).optional(),
  vendor: z.string().trim().max(100).optional(),
  overdueHours: z.coerce.number().positive().max(720).optional(),
});

export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (!auth.ok) {
    return auth.response;
  }

  const sp = request.nextUrl.searchParams;
  const parsed = analyticsQuerySchema.safeParse({
    fromDate: sp.get("fromDate") || undefined,
    toDate: sp.get("toDate") || undefined,
    status: sp.get("status") || undefined,
    vendor: sp.get("vendor") || undefined,
    overdueHours: sp.get("overdueHours") || undefined,
  });

  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Invalid analytics query parameters.",
        details: parsed.error.flatten().fieldErrors,
      },
      { status: 400 }
    );
  }

  const { fromDate, toDate, status, vendor, overdueHours } = parsed.data;
  const clauses: Prisma.PurchaseOrderWhereInput[] = [
    getVisiblePOWhere(auth.user),
  ];

  if (status) clauses.push({ status });
  if (vendor) {
    clauses.push({ vendorName: { contains: vendor, mode: "insensitive" } });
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
    const rows = await prisma.purchaseOrder.findMany({
      where,
      select: {
        id: true,
        poNumber: true,
        poDate: true,
        vendorName: true,
        documentTotal: true,
        status: true,
        requiredApprovalLevels: true,
        currentApprovalLevel: true,
        financeStatus: true,
        gstVerified: true,
        submittedAt: true,
        decidedAt: true,
        createdAt: true,
      },
    });

    const analytics = computePOAnalytics(
      rows.map((r) => ({
        ...r,
        documentTotal: Number(r.documentTotal.toString()),
      })),
      { overdueThresholdHours: overdueHours }
    );

    return NextResponse.json(
      {
        role: auth.user.role,
        analytics,
      },
      { status: 200 }
    );
  } catch (err) {
    logError("api.analytics", "Failed to compute PO analytics", err, {
      userId: auth.user.id,
    });
    return NextResponse.json(
      { error: "Unable to load analytics." },
      { status: 500 }
    );
  }
}
