import { NextRequest, NextResponse } from "next/server";
import type { RoleName } from "@prisma/client";
import {
  getAuthenticatedUser,
  type AuthenticatedUser,
} from "@/lib/auth";
import { logWarn } from "@/lib/logger";

export type Permission =
  | "users:manage"
  | "po:create"
  | "po:read"
  | "po:edit"
  | "po:approve"
  | "po:reject"
  | "finance:review"
  | "audit:read";

export const ROLE_PERMISSIONS: Record<RoleName, readonly Permission[]> = {
  ADMIN: [
    "users:manage",
    "po:create",
    "po:read",
    "po:edit",
    "po:approve",
    "po:reject",
    "finance:review",
    "audit:read",
  ],
  PROCUREMENT: ["po:create", "po:read", "po:edit"],
  FINANCE: ["po:read", "finance:review", "audit:read"],
  APPROVER: ["po:read", "po:approve", "po:reject"],
};

export function getPermissionsForRole(role: RoleName): readonly Permission[] {
  return ROLE_PERMISSIONS[role] ?? [];
}

export function hasPermission(role: RoleName, permission: Permission): boolean {
  return getPermissionsForRole(role).includes(permission);
}

export type AuthGuardResult =
  | { ok: true; user: AuthenticatedUser }
  | { ok: false; response: NextResponse };

/**
 * Enforces authentication (returns 401 when missing, expired, or invalid).
 */
export async function requireAuth(request: NextRequest): Promise<AuthGuardResult> {
  const user = await getAuthenticatedUser(request);
  if (!user) {
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Authentication required." },
        { status: 401 }
      ),
    };
  }
  return { ok: true, user };
}

/**
 * Enforces server-side role authorization (401 unauthenticated, 403 forbidden).
 */
export async function requireRole(
  request: NextRequest,
  allowedRoles: readonly RoleName[]
): Promise<AuthGuardResult> {
  const auth = await requireAuth(request);
  if (!auth.ok) {
    return auth;
  }

  if (!allowedRoles.includes(auth.user.role)) {
    logWarn("rbac.requireRole", "Access denied due to insufficient role", {
      userId: auth.user.id,
      userRole: auth.user.role,
      requiredRoles: allowedRoles,
      path: request.nextUrl.pathname,
    });
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Forbidden: insufficient role permissions." },
        { status: 403 }
      ),
    };
  }

  return auth;
}

/**
 * Enforces server-side granular permission authorization (401 unauthenticated, 403 forbidden).
 */
export async function requirePermission(
  request: NextRequest,
  permission: Permission
): Promise<AuthGuardResult> {
  const auth = await requireAuth(request);
  if (!auth.ok) {
    return auth;
  }

  if (!hasPermission(auth.user.role, permission)) {
    logWarn(
      "rbac.requirePermission",
      "Access denied due to missing permission",
      {
        userId: auth.user.id,
        userRole: auth.user.role,
        requiredPermission: permission,
        path: request.nextUrl.pathname,
      }
    );
    return {
      ok: false,
      response: NextResponse.json(
        { error: "Forbidden: you do not have permission for this action." },
        { status: 403 }
      ),
    };
  }

  return auth;
}
