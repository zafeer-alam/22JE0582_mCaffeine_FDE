import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import {
  getClientIp,
  setSessionCookie,
  signSessionToken,
  verifyPasswordTimingSafe,
} from "@/lib/auth";
import { getPermissionsForRole } from "@/lib/rbac";
import { checkRateLimit } from "@/lib/rate-limit";
import { logError, logInfo, logWarn } from "@/lib/logger";

export const dynamic = "force-dynamic";

const loginSchema = z.object({
  email: z
    .string()
    .trim()
    .min(1, "Email is required.")
    .email("Please enter a valid email address.")
    .max(255)
    .transform((v) => v.toLowerCase()),
  password: z
    .string()
    .min(1, "Password is required.")
    .max(128, "Password is too long."),
});

export async function POST(request: NextRequest) {
  const clientIp = getClientIp(request) || "local";
  const rl = checkRateLimit(`login:${clientIp}`, 40, 60_000);
  if (!rl.allowed) {
    return NextResponse.json(
      { error: "Too many sign-in attempts. Please wait a minute and try again." },
      {
        status: 429,
        headers: { "Retry-After": String(rl.retryAfterSeconds) },
      }
    );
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

  const parsed = loginSchema.safeParse(body);
  if (!parsed.success) {
    return NextResponse.json(
      {
        error: "Validation failed.",
        details: parsed.error.flatten().fieldErrors,
      },
      { status: 400 }
    );
  }

  const { email, password } = parsed.data;
  const ipAddress = getClientIp(request);

  try {
    const dbUser = await prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        email: true,
        name: true,
        passwordHash: true,
        isActive: true,
        role: {
          select: { name: true },
        },
      },
    });

    const isValid = await verifyPasswordTimingSafe(
      password,
      dbUser?.passwordHash
    );

    if (!dbUser || !isValid || !dbUser.isActive) {
      logWarn("api.auth.login", "Failed login attempt", {
        email,
        reason: !dbUser
          ? "user_not_found"
          : !dbUser.isActive
            ? "user_inactive"
            : "invalid_password",
      });

      await prisma.auditLog
        .create({
          data: {
            userId: dbUser?.id ?? null,
            action: "LOGIN_FAILED",
            entityType: "User",
            entityId: dbUser?.id ?? null,
            metadata: { email },
            ipAddress,
          },
        })
        .catch((err) => logError("api.auth.login", "Audit log write failed", err));

      return NextResponse.json(
        { error: "Invalid email or password." },
        { status: 401 }
      );
    }

    const authUser = {
      id: dbUser.id,
      email: dbUser.email,
      name: dbUser.name,
      role: dbUser.role.name,
    };

    const token = await signSessionToken(authUser);

    await prisma.auditLog
      .create({
        data: {
          userId: authUser.id,
          action: "LOGIN_SUCCESS",
          entityType: "User",
          entityId: authUser.id,
          metadata: { role: authUser.role },
          ipAddress,
        },
      })
      .catch((err) => logError("api.auth.login", "Audit log write failed", err));

    logInfo("api.auth.login", "User authenticated", {
      userId: authUser.id,
      role: authUser.role,
    });

    const response = NextResponse.json(
      {
        user: {
          ...authUser,
          permissions: getPermissionsForRole(authUser.role),
        },
      },
      { status: 200 }
    );

    setSessionCookie(response, token);
    return response;
  } catch (err) {
    logError("api.auth.login", "Unexpected error during login", err);
    return NextResponse.json(
      { error: "Unable to complete sign-in right now. Please try again." },
      { status: 500 }
    );
  }
}
