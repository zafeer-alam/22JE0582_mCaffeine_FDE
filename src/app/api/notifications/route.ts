import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { prisma } from "@/lib/db";
import { requireAuth } from "@/lib/rbac";
import { logError } from "@/lib/logger";

export const dynamic = "force-dynamic";

const markReadSchema = z.object({
  id: z.string().trim().min(1).optional(),
  markAllRead: z.boolean().optional(),
});

export async function GET(request: NextRequest) {
  const auth = await requireAuth(request);
  if (!auth.ok) {
    return auth.response;
  }

  try {
    const [unreadCount, items] = await Promise.all([
      prisma.notification.count({
        where: { userId: auth.user.id, isRead: false },
      }),
      prisma.notification.findMany({
        where: { userId: auth.user.id },
        orderBy: { createdAt: "desc" },
        take: 30,
        select: {
          id: true,
          purchaseOrderId: true,
          type: true,
          title: true,
          message: true,
          isRead: true,
          readAt: true,
          createdAt: true,
        },
      }),
    ]);

    return NextResponse.json(
      {
        unreadCount,
        items: items.map((n) => ({
          ...n,
          readAt: n.readAt ? n.readAt.toISOString() : null,
          createdAt: n.createdAt.toISOString(),
        })),
      },
      { status: 200 }
    );
  } catch (err) {
    logError("api.notifications.list", "Failed to load notifications", err, {
      userId: auth.user.id,
    });
    return NextResponse.json(
      { error: "Unable to load notifications." },
      { status: 500 }
    );
  }
}

export async function PATCH(request: NextRequest) {
  const auth = await requireAuth(request);
  if (!auth.ok) {
    return auth.response;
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

  const parsed = markReadSchema.safeParse(body);
  if (!parsed.success || (!parsed.data.id && !parsed.data.markAllRead)) {
    return NextResponse.json(
      { error: "Provide either id or markAllRead: true." },
      { status: 400 }
    );
  }

  try {
    const now = new Date();
    if (parsed.data.markAllRead) {
      await prisma.notification.updateMany({
        where: { userId: auth.user.id, isRead: false },
        data: { isRead: true, readAt: now },
      });
    } else if (parsed.data.id) {
      const updated = await prisma.notification.updateMany({
        where: { id: parsed.data.id, userId: auth.user.id },
        data: { isRead: true, readAt: now },
      });
      if (updated.count === 0) {
        return NextResponse.json(
          { error: "Notification not found." },
          { status: 404 }
        );
      }
    }

    const unreadCount = await prisma.notification.count({
      where: { userId: auth.user.id, isRead: false },
    });

    return NextResponse.json({ status: "OK", unreadCount }, { status: 200 });
  } catch (err) {
    logError("api.notifications.read", "Failed to update notification", err, {
      userId: auth.user.id,
    });
    return NextResponse.json(
      { error: "Unable to update notifications." },
      { status: 500 }
    );
  }
}
