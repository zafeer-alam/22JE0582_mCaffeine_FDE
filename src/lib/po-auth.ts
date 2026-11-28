import type { Prisma, PurchaseOrderStatus } from "@prisma/client";
import type { AuthenticatedUser } from "@/lib/auth";

/**
 * Returns the Prisma WHERE clause restricting PurchaseOrder listing
 * strictly to records the authenticated user is permitted to see.
 */
export function getVisiblePOWhere(
  user: AuthenticatedUser
): Prisma.PurchaseOrderWhereInput {
  switch (user.role) {
    case "ADMIN":
    case "FINANCE":
      return {};
    case "PROCUREMENT":
      return { creatorId: user.id };
    case "APPROVER":
      return {
        OR: [
          { status: { in: ["SUBMITTED", "APPROVED", "REJECTED"] } },
          { creatorId: user.id },
        ],
      };
    default:
      return { id: "__never__" };
  }
}

/**
 * Checks whether the authenticated user is allowed to view a specific PO.
 */
export function canViewPO(
  user: AuthenticatedUser,
  po: { creatorId: string; status: PurchaseOrderStatus }
): boolean {
  if (user.role === "ADMIN" || user.role === "FINANCE") {
    return true;
  }
  if (user.role === "PROCUREMENT") {
    return po.creatorId === user.id;
  }
  if (user.role === "APPROVER") {
    return po.status !== "DRAFT" || po.creatorId === user.id;
  }
  return false;
}

/**
 * Checks whether the authenticated user can edit a PO (DRAFT or REJECTED only).
 */
export function canEditPO(
  user: AuthenticatedUser,
  po: { creatorId: string; status: PurchaseOrderStatus }
): { allowed: boolean; reason?: string; httpStatus?: 403 | 404 | 409 } {
  if (user.role !== "ADMIN" && user.role !== "PROCUREMENT") {
    return {
      allowed: false,
      reason: "Forbidden: your role cannot edit Purchase Orders.",
      httpStatus: 403,
    };
  }
  if (user.role === "PROCUREMENT" && po.creatorId !== user.id) {
    return {
      allowed: false,
      reason: "Purchase Order not found.",
      httpStatus: 404,
    };
  }
  if (po.status !== "DRAFT" && po.status !== "REJECTED") {
    return {
      allowed: false,
      reason: `Cannot edit a Purchase Order in ${po.status} state.`,
      httpStatus: 409,
    };
  }
  return { allowed: true };
}

/**
 * Checks whether the authenticated user can delete a PO (DRAFT only).
 */
export function canDeletePO(
  user: AuthenticatedUser,
  po: { creatorId: string; status: PurchaseOrderStatus }
): { allowed: boolean; reason?: string; httpStatus?: 403 | 404 | 409 } {
  if (user.role !== "ADMIN" && user.role !== "PROCUREMENT") {
    return {
      allowed: false,
      reason: "Forbidden: your role cannot delete Purchase Orders.",
      httpStatus: 403,
    };
  }
  if (user.role === "PROCUREMENT" && po.creatorId !== user.id) {
    return {
      allowed: false,
      reason: "Purchase Order not found.",
      httpStatus: 404,
    };
  }
  if (po.status !== "DRAFT") {
    return {
      allowed: false,
      reason: `Only DRAFT Purchase Orders can be deleted (current status: ${po.status}).`,
      httpStatus: 409,
    };
  }
  return { allowed: true };
}

/**
 * Serializes a Prisma PurchaseOrder (with Decimal fields) into clean JSON-safe primitives.
 */
export function serializePO(po: {
  id: string;
  poNumber: string;
  poDate: Date;
  vendorName: string;
  vendorAddress?: string | null;
  vendorGstin?: string | null;
  subtotal?: { toString(): string } | null;
  taxAmount?: { toString(): string } | null;
  taxRate?: { toString(): string } | null;
  documentTotal: { toString(): string };
  calculatedTotal: { toString(): string };
  status: PurchaseOrderStatus;
  extractionMethod: string;
  pdfStorageKey: string | null;
  rejectionReason: string | null;
  lastValidationStatus?: string | null;
  lastValidatedAt?: Date | null;
  requiredApprovalLevels?: number;
  currentApprovalLevel?: number;
  financeStatus?: string;
  gstVerified?: boolean;
  financeNotes?: string | null;
  financeReviewedAt?: Date | null;
  submittedAt: Date | null;
  decidedAt: Date | null;
  decidedById: string | null;
  creatorId: string;
  createdAt: Date;
  updatedAt: Date;
  creator?: { id: string; name: string; email: string } | null;
  decidedBy?: { id: string; name: string; email: string } | null;
  financeReviewedBy?: { id: string; name: string; email: string } | null;
  approvalSteps?: Array<{
    id: string;
    level: number;
    requiredRole: string;
    status: string;
    decidedAt: Date | null;
    remark: string | null;
    decidedBy: { id: string; name: string; email: string } | null;
  }>;
  lineItems?: Array<{
    id: string;
    sku: string | null;
    description: string;
    quantity: number;
    unitPrice: { toString(): string };
    totalAmount: { toString(): string };
    sortOrder: number;
  }>;
  auditLogs?: Array<{
    id: string;
    action: string;
    entityType: string;
    entityId: string | null;
    metadata: unknown;
    createdAt: Date;
    user: { id: string; name: string; email: string; role: { name: string } } | null;
  }>;
  documents?: Array<{
    id: string;
    originalFilename: string;
    mimeType: string;
    fileSize: number;
    extractionStatus: string;
    extractionMethod: string;
    extractedText: string | null;
    pageTexts: unknown;
    structuredData: unknown;
    extractionError: string | null;
    createdAt: Date;
    uploadedBy: { id: string; name: string; email: string } | null;
  }>;
  validationRuns?: Array<{
    id: string;
    triggerType: string;
    overallStatus: string;
    mathStatus: string;
    reconciliationStatus: string;
    criticalCount: number;
    warningCount: number;
    report: unknown;
    createdAt: Date;
    triggeredBy: { id: string; name: string; email: string } | null;
  }>;
}) {
  const docTotalNum = Number(po.documentTotal.toString());
  const calcTotalNum = Number(po.calculatedTotal.toString());
  return {
    id: po.id,
    poNumber: po.poNumber,
    poDate: po.poDate.toISOString().slice(0, 10),
    vendorName: po.vendorName,
    vendorAddress: po.vendorAddress ?? null,
    vendorGstin: po.vendorGstin ?? null,
    subtotal: po.subtotal ? Number(po.subtotal.toString()) : null,
    taxAmount: po.taxAmount ? Number(po.taxAmount.toString()) : null,
    taxRate: po.taxRate ? Number(po.taxRate.toString()) : null,
    documentTotal: docTotalNum,
    calculatedTotal: calcTotalNum,
    totalsMatch: Math.abs(Math.round(docTotalNum * 100) - Math.round(calcTotalNum * 100)) <= 100,
    status: po.status,
    extractionMethod: po.extractionMethod,
    pdfStorageKey: po.pdfStorageKey,
    rejectionReason: po.rejectionReason,
    lastValidationStatus: po.lastValidationStatus ?? null,
    lastValidatedAt: po.lastValidatedAt ? po.lastValidatedAt.toISOString() : null,
    requiredApprovalLevels: po.requiredApprovalLevels ?? 1,
    currentApprovalLevel: po.currentApprovalLevel ?? 0,
    financeStatus: po.financeStatus ?? "NOT_REQUIRED",
    gstVerified: po.gstVerified ?? false,
    financeNotes: po.financeNotes ?? null,
    financeReviewedAt: po.financeReviewedAt ? po.financeReviewedAt.toISOString() : null,
    submittedAt: po.submittedAt ? po.submittedAt.toISOString() : null,
    decidedAt: po.decidedAt ? po.decidedAt.toISOString() : null,
    decidedById: po.decidedById,
    creatorId: po.creatorId,
    createdAt: po.createdAt.toISOString(),
    updatedAt: po.updatedAt.toISOString(),
    ...(po.creator !== undefined ? { creator: po.creator } : {}),
    ...(po.decidedBy !== undefined ? { decidedBy: po.decidedBy } : {}),
    ...(po.financeReviewedBy !== undefined
      ? { financeReviewedBy: po.financeReviewedBy }
      : {}),
    ...(po.approvalSteps !== undefined
      ? {
          approvalSteps: po.approvalSteps.map((s) => ({
            id: s.id,
            level: s.level,
            requiredRole: s.requiredRole,
            status: s.status,
            decidedAt: s.decidedAt ? s.decidedAt.toISOString() : null,
            remark: s.remark,
            decidedBy: s.decidedBy,
          })),
        }
      : {}),
    ...(po.lineItems !== undefined
      ? {
          lineItems: po.lineItems.map((li) => ({
            id: li.id,
            sku: li.sku,
            description: li.description,
            quantity: li.quantity,
            unitPrice: Number(li.unitPrice.toString()),
            totalAmount: Number(li.totalAmount.toString()),
            sortOrder: li.sortOrder,
          })),
        }
      : {}),
    ...(po.auditLogs !== undefined
      ? {
          auditLogs: po.auditLogs.map((log) => ({
            id: log.id,
            action: log.action,
            metadata: log.metadata,
            createdAt: log.createdAt.toISOString(),
            actor: log.user
              ? {
                  id: log.user.id,
                  name: log.user.name,
                  email: log.user.email,
                  role: log.user.role.name,
                }
              : null,
          })),
        }
      : {}),
    ...(po.documents !== undefined
      ? {
          documents: po.documents.map((doc) => ({
            id: doc.id,
            originalFilename: doc.originalFilename,
            mimeType: doc.mimeType,
            fileSize: doc.fileSize,
            extractionStatus: doc.extractionStatus,
            extractionMethod: doc.extractionMethod,
            extractedText: doc.extractedText,
            pageTexts: doc.pageTexts,
            structuredData: doc.structuredData,
            extractionError: doc.extractionError,
            createdAt: doc.createdAt.toISOString(),
            uploadedBy: doc.uploadedBy,
          })),
        }
      : {}),
    ...(po.validationRuns !== undefined
      ? {
          validationRuns: po.validationRuns.map((run) => ({
            id: run.id,
            triggerType: run.triggerType,
            overallStatus: run.overallStatus,
            mathStatus: run.mathStatus,
            reconciliationStatus: run.reconciliationStatus,
            criticalCount: run.criticalCount,
            warningCount: run.warningCount,
            report: run.report,
            createdAt: run.createdAt.toISOString(),
            triggeredBy: run.triggeredBy,
          })),
        }
      : {}),
  };
}
