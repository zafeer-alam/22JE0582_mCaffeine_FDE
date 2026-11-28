import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import {
  clearSessionCookie,
  getAuthenticatedUser,
  getClientIp,
} from "@/lib/auth";
import { logError, logInfo } from "@/lib/logger";

export const dynamic = "force-dynamic";

export async function POST(request: NextRequest) {
  try {
    const user = await getAuthenticatedUser(request);

    if (user) {
      await prisma.auditLog
        .create({
          data: {
            userId: user.id,
            action: "LOGOUT",
            entityType: "User",
            entityId: user.id,
            ipAddress: getClientIp(request),
          },
        })
        .catch((err) =>
          logError("api.auth.logout", "Audit log write failed", err)
        );

      logInfo("api.auth.logout", "User signed out", { userId: user.id });
    }

    const response = NextResponse.json(
      { status: "OK", message: "Signed out successfully." },
      { status: 200 }
    );
    clearSessionCookie(response);
    return response;
  } catch (err) {
    logError("api.auth.logout", "Unexpected error during logout", err);
    const response = NextResponse.json(
      { status: "OK", message: "Signed out." },
      { status: 200 }
    );
    clearSessionCookie(response);
    return response;
  }
}
