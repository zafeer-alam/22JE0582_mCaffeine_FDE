import { NextRequest, NextResponse } from "next/server";
import { getPermissionsForRole, requireAuth } from "@/lib/rbac";
import { logError } from "@/lib/logger";

export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const auth = await requireAuth(request);
    if (!auth.ok) {
      return auth.response;
    }

    return NextResponse.json(
      {
        user: {
          ...auth.user,
          permissions: getPermissionsForRole(auth.user.role),
        },
      },
      { status: 200 }
    );
  } catch (err) {
    logError("api.auth.me", "Unexpected error loading current user", err);
    return NextResponse.json(
      { error: "Unable to verify session." },
      { status: 500 }
    );
  }
}
