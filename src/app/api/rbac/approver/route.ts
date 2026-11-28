import { NextRequest, NextResponse } from "next/server";
import { requireRole } from "@/lib/rbac";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = await requireRole(request, ["APPROVER", "CREATOR_APPROVER"]);
  if (!auth.ok) {
    return auth.response;
  }

  return NextResponse.json(
    {
      status: "OK",
      scope: "approver",
      user: auth.user,
    },
    { status: 200 }
  );
}
