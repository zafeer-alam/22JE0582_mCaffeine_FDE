import type { NotificationType, Prisma, RoleName } from "@prisma/client";

const DEFAULT_HIGH_VALUE_THRESHOLD_INR = 150_000; // ₹1,50,000 triggers L1 + L2 approval

export function getHighValueThresholdInr(): number {
  const raw = process.env.HIGH_VALUE_PO_THRESHOLD_INR;
  if (!raw) return DEFAULT_HIGH_VALUE_THRESHOLD_INR;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0
    ? parsed
    : DEFAULT_HIGH_VALUE_THRESHOLD_INR;
}

/**
 * Amount-based multi-level approval routing:
 * - Below ₹1,50,000 -> Level 1 only (APPROVER or ADMIN)
 * - At or above ₹1,50,000 -> Sequential L1 (APPROVER) followed by L2 (ADMIN)
 */
export function getRequiredApprovalLevels(
  documentTotalInr: number,
  thresholdInr = getHighValueThresholdInr()
): { requiredLevels: 1 | 2; steps: Array<{ level: number; requiredRole: RoleName }> } {
  if (documentTotalInr >= thresholdInr) {
    return {
      requiredLevels: 2,
      steps: [
        { level: 1, requiredRole: "APPROVER" },
        { level: 2, requiredRole: "ADMIN" },
      ],
    };
  }
  return {
    requiredLevels: 1,
    steps: [{ level: 1, requiredRole: "APPROVER" }],
  };
}

/**
 * Creates in-app notifications for all active users matching target roles (excluding optional actor/creator).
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
