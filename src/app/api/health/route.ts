import { NextResponse } from "next/server";
import { prisma } from "@/lib/db";
import { logError } from "@/lib/logger";

export const dynamic = "force-dynamic";

export async function GET() {
  const timestamp = new Date().toISOString();

  if (!process.env.DATABASE_URL) {
    logError("api.health", "DATABASE_URL is not configured");
    return NextResponse.json(
      {
        status: "ERROR",
        timestamp,
        database: "disconnected",
        error: "Database connection is not configured.",
      },
      { status: 503 }
    );
  }

  try {
    await prisma.$queryRaw`SELECT 1`;
    return NextResponse.json(
      {
        status: "OK",
        timestamp,
        database: "connected",
        uptime_seconds: Math.floor(process.uptime()),
      },
      { status: 200 }
    );
  } catch (err) {
    logError("api.health", "Database health check failed", err);
    return NextResponse.json(
      {
        status: "ERROR",
        timestamp,
        database: "disconnected",
        error: "Unable to reach the database.",
      },
      { status: 503 }
    );
  }
}
