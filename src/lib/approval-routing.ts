import type { NotificationType, Prisma, RoleName } from "@prisma/client";

/**
 * Roles eligible to approve or reject submitted POs (excluding the PO creator).
 * Admin is explicitly excluded so Admin is never automatically an approver.
 */
export const APPROVER_ROLES: RoleName[] = ["APPROVER", "CREATOR_APPROVER"];

/**
 * Creates in-app notifications for all active users matching target roles
 * (excluding optional actor/creator).
 */
export async function notifyRoles(
  tx: Prisma.TransactionClient,
  params: {
    roles: RoleName[];
    excludeUserIds?: string[];
    purchaseOrderId: string;
    type: NotificationType;
    title: string;
    message: string;
  }
): Promise<number> {
  const recipients = await tx.user.findMany({
    where: {
      isActive: true,
      role: { name: { in: params.roles } },
      ...(params.excludeUserIds && params.excludeUserIds.length > 0
        ? { id: { notIn: params.excludeUserIds } }
        : {}),
    },
    select: { id: true },
  });

  if (recipients.length === 0) return 0;

  await tx.notification.createMany({
    data: recipients.map((u) => ({
      userId: u.id,
      purchaseOrderId: params.purchaseOrderId,
      type: params.type,
      title: params.title,
      message: params.message,
    })),
  });

  return recipients.length;
}

export async function notifyUser(
  tx: Prisma.TransactionClient,
  params: {
    userId: string;
    purchaseOrderId: string;
    type: NotificationType;
    title: string;
    message: string;
  }
): Promise<void> {
  await tx.notification.create({
    data: {
      userId: params.userId,
      purchaseOrderId: params.purchaseOrderId,
      type: params.type,
      title: params.title,
      message: params.message,
    },
  });
}
