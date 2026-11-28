import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/rbac";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = await requireRole(request, ["ADMIN", "FINANCE"]);
  if (!auth.ok) {
    return auth.response;
  }

  return NextResponse.json(
    {
      access: "granted",
      scope: "FINANCE",
      user: auth.user,
    },
    { status: 200 }
  );
}
