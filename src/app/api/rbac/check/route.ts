import { NextRequest, NextResponse } from "next/server";
import { getPermissionsForRole, requireAuth } from "@/lib/rbac";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (!auth.ok) {
    return auth.response;
  }

  return NextResponse.json(
    {
      access: "granted",
      scope: "authenticated",
      user: {
        id: auth.user.id,
        email: auth.user.email,
        role: auth.user.role,
        permissions: getPermissionsForRole(auth.user.role),
      },
    },
    { status: 200 }
  );
}
