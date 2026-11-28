import { NextRequest, NextResponse } from "next/server";
import { requireAuth } from "@/lib/rbac";

export const dynamic = "force-dynamic";

/**
 * Separate Finance Review approval stage has been retired to align with the
 * single-stage PEP Brands FDE Assignment workflow (DRAFT -> SUBMITTED -> APPROVED/REJECTED).
 * Mathematical, GST, and PDF reconciliation checks remain available at POST /api/pos/[id]/validate.
 */
export async function POST(request: NextRequest) {
  const auth = await requireAuth(request);
  if (!auth.ok) {
    return auth.response;
  }

  return NextResponse.json(
    {
      error:
        "Finance review approval stage has been retired. Use /api/pos/[id]/validate for financial & GST checks and /api/pos/[id]/approve or /reject for Approver decisions.",
    },
    { status: 410 }
  );
}
