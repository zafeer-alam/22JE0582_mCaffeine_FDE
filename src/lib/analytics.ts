import type { FinanceReviewStatus, PurchaseOrderStatus } from "@prisma/client";
import { formatDisplayDate } from "@/lib/po-validation";

export interface AnalyticsPORecord {
  id: string;
  poNumber: string;
  poDate: Date;
  vendorName: string;
  documentTotal: number;
  status: PurchaseOrderStatus;
  requiredApprovalLevels: number;
  currentApprovalLevel: number;
  financeStatus: FinanceReviewStatus;
  gstVerified: boolean;
  submittedAt: Date | null;
  decidedAt: Date | null;
  createdAt: Date;
}

export interface MonthlyTrendItem {
  month: string; // YYYY-MM
  createdCount: number;
  approvedCount: number;
  approvedValue: number;
}

export interface VendorSpendItem {
  vendorName: string;
  poCount: number;
  approvedValue: number;
  totalValue: number;
}

export interface OverduePOItem {
  id: string;
  poNumber: string;
  vendorName: string;
  documentTotal: number;
  currentApprovalLevel: number;
  requiredApprovalLevels: number;
  hoursWaiting: number;
}

export interface POAnalyticsReport {
  summary: {
    total: number;
    draft: number;
    submitted: number;
    approved: number;
    rejected: number;
    pendingL1: number;
    pendingL2: number;
    pendingFinance: number;
    totalApprovedValue: number;
    totalSubmittedValue: number;
    averageApprovedValue: number;
  };
  monthlyTrends: MonthlyTrendItem[];
  vendorSpending: VendorSpendItem[];
  approvalTurnaround: {
    sampleCount: number;
    averageHours: number | null;
    minHours: number | null;
    maxHours: number | null;
  };
  financeStats: {
    pending: number;
    verified: number;
    rejected: number;
    gstVerifiedCount: number;
    verificationRatePercent: number;
  };
  overdueApprovals: {
    thresholdHours: number;
    count: number;
    items: OverduePOItem[];
  };
  generatedAt: string;
}

const DEFAULT_OVERDUE_HOURS = 48;

export function getOverdueThresholdHours(): number {
  const raw = process.env.OVERDUE_APPROVAL_HOURS;
  if (!raw) return DEFAULT_OVERDUE_HOURS;
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_OVERDUE_HOURS;
}

/**
 * Pure analytics aggregator over database PurchaseOrder records.
 * Uses integer paise accumulation for monetary totals.
 */
export function computePOAnalytics(
  records: readonly AnalyticsPORecord[],
  options?: { now?: Date; overdueThresholdHours?: number }
): POAnalyticsReport {
  const now = options?.now ?? new Date();
  const overdueThresholdHours =
    options?.overdueThresholdHours ?? getOverdueThresholdHours();

  let draft = 0;
  let submitted = 0;
  let approved = 0;
  let rejected = 0;
  let pendingL1 = 0;
  let pendingL2 = 0;
  let totalApprovedPaise = 0;
  let totalSubmittedPaise = 0;

  let financePending = 0;
  let financeVerified = 0;
  let financeRejected = 0;
  let gstVerifiedCount = 0;

  const monthlyMap = new Map<
    string,
    { createdCount: number; approvedCount: number; approvedPaise: number }
  >();
  const vendorMap = new Map<
    string,
    { poCount: number; approvedPaise: number; totalPaise: number }
  >();
  const turnaroundHours: number[] = [];
  const overdueItems: OverduePOItem[] = [];

  for (const po of records) {
    const amountPaise = Math.round(po.documentTotal * 100);

    if (po.status === "DRAFT") draft++;
    else if (po.status === "SUBMITTED") {
      submitted++;
      totalSubmittedPaise += amountPaise;
      if ((po.currentApprovalLevel || 1) >= 2) pendingL2++;
      else pendingL1++;

      if (po.submittedAt) {
        const hoursWaiting =
          (now.getTime() - po.submittedAt.getTime()) / (1000 * 60 * 60);
        if (hoursWaiting >= overdueThresholdHours) {
          overdueItems.push({
            id: po.id,
            poNumber: po.poNumber,
            vendorName: po.vendorName,
            documentTotal: po.documentTotal,
            currentApprovalLevel: po.currentApprovalLevel || 1,
            requiredApprovalLevels: po.requiredApprovalLevels || 1,
            hoursWaiting: Number(hoursWaiting.toFixed(1)),
          });
        }
      }
    } else if (po.status === "APPROVED") {
      approved++;
      totalApprovedPaise += amountPaise;
      if (po.submittedAt && po.decidedAt) {
        const hrs = Math.max(
          0,
          (po.decidedAt.getTime() - po.submittedAt.getTime()) / (1000 * 60 * 60)
        );
        turnaroundHours.push(hrs);
      }
    } else if (po.status === "REJECTED") {
      rejected++;
    }

    // Finance stats
    if (po.financeStatus === "PENDING") financePending++;
    else if (po.financeStatus === "VERIFIED") financeVerified++;
    else if (po.financeStatus === "REJECTED") financeRejected++;
    if (po.gstVerified) gstVerifiedCount++;

    // Monthly trends keyed by YYYY-MM of poDate
    const monthKey = po.poDate.toISOString().slice(0, 7);
    const mEntry = monthlyMap.get(monthKey) ?? {
      createdCount: 0,
      approvedCount: 0,
      approvedPaise: 0,
    };
    mEntry.createdCount++;
    if (po.status === "APPROVED") {
      mEntry.approvedCount++;
      mEntry.approvedPaise += amountPaise;
    }
    monthlyMap.set(monthKey, mEntry);

    // Vendor spending
    const vendorKey = po.vendorName.trim() || "Unknown Vendor";
    const vEntry = vendorMap.get(vendorKey) ?? {
      poCount: 0,
      approvedPaise: 0,
      totalPaise: 0,
    };
    vEntry.poCount++;
    vEntry.totalPaise += amountPaise;
    if (po.status === "APPROVED") {
      vEntry.approvedPaise += amountPaise;
    }
    vendorMap.set(vendorKey, vEntry);
  }

  const monthlyTrends: MonthlyTrendItem[] = [...monthlyMap.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, m]) => ({
      month,
      createdCount: m.createdCount,
      approvedCount: m.approvedCount,
      approvedValue: Number((m.approvedPaise / 100).toFixed(2)),
    }));

  const vendorSpending: VendorSpendItem[] = [...vendorMap.entries()]
    .map(([vendorName, v]) => ({
      vendorName,
      poCount: v.poCount,
      approvedValue: Number((v.approvedPaise / 100).toFixed(2)),
      totalValue: Number((v.totalPaise / 100).toFixed(2)),
    }))
    .sort((a, b) => b.approvedValue - a.approvedValue || b.totalValue - a.totalValue)
    .slice(0, 10);

  const avgTurnaround =
    turnaroundHours.length > 0
      ? Number(
          (
            turnaroundHours.reduce((a, b) => a + b, 0) / turnaroundHours.length
          ).toFixed(2)
        )
      : null;

  const financeTotalReviewed = financePending + financeVerified + financeRejected;
  const verificationRatePercent =
    financeTotalReviewed > 0
      ? Number(((financeVerified / financeTotalReviewed) * 100).toFixed(1))
      : 0;

  overdueItems.sort((a, b) => b.hoursWaiting - a.hoursWaiting);

  return {
    summary: {
      total: records.length,
      draft,
      submitted,
      approved,
      rejected,
      pendingL1,
      pendingL2,
      pendingFinance: financePending,
      totalApprovedValue: Number((totalApprovedPaise / 100).toFixed(2)),
      totalSubmittedValue: Number((totalSubmittedPaise / 100).toFixed(2)),
      averageApprovedValue:
        approved > 0
          ? Number((totalApprovedPaise / approved / 100).toFixed(2))
          : 0,
    },
    monthlyTrends,
    vendorSpending,
    approvalTurnaround: {
      sampleCount: turnaroundHours.length,
      averageHours: avgTurnaround,
      minHours:
        turnaroundHours.length > 0
          ? Number(Math.min(...turnaroundHours).toFixed(2))
          : null,
      maxHours:
        turnaroundHours.length > 0
          ? Number(Math.max(...turnaroundHours).toFixed(2))
          : null,
    },
    financeStats: {
      pending: financePending,
      verified: financeVerified,
      rejected: financeRejected,
      gstVerifiedCount,
      verificationRatePercent,
    },
    overdueApprovals: {
      thresholdHours: overdueThresholdHours,
      count: overdueItems.length,
      items: overdueItems.slice(0, 10),
    },
    generatedAt: now.toISOString(),
  };
}

/**
 * Neutralizes CSV formula injection (=, +, -, @) and quotes RFC 4180 cells safely.
 */
export function escapeCsvCell(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined) return "";
  let str = String(value);
  if (/^[=+\-@\t\r]/.test(str)) {
    str = `'${str}`;
  }
  if (/[",\r\n]/.test(str)) {
    return `"${str.replace(/"/g, '""')}"`;
  }
  return str;
}

export interface ExportPORow {
  poNumber: string;
  poDate: Date;
  vendorName: string;
  vendorGstin: string | null;
  status: string;
  requiredApprovalLevels: number;
  currentApprovalLevel: number;
  financeStatus: string;
  gstVerified: boolean;
  subtotal: number | null;
  taxAmount: number | null;
  documentTotal: number;
  calculatedTotal: number;
  creatorName: string;
  deciderName: string;
  createdAt: Date;
}

export function buildPOExportCsv(rows: readonly ExportPORow[]): string {
  const headers = [
    "PO Number",
    "PO Date (DD-MM-YYYY)",
    "Vendor Name",
    "Vendor GSTIN",
    "Status",
    "Approval Level",
    "Finance Status",
    "GST Verified",
    "Subtotal (INR)",
    "Tax Amount (INR)",
    "Document Total (INR)",
    "Calculated Total (INR)",
    "Created By",
    "Decided By",
    "Created At (IST)",
  ];

  const lines = [headers.map(escapeCsvCell).join(",")];
  for (const r of rows) {
    const levelLabel =
      r.status === "SUBMITTED"
        ? `L${r.currentApprovalLevel || 1}/${r.requiredApprovalLevels || 1}`
        : `L${r.requiredApprovalLevels || 1}`;
    const createdIst = r.createdAt.toLocaleString("en-IN", {
      timeZone: "Asia/Kolkata",
    });

    lines.push(
      [
        r.poNumber,
        formatDisplayDate(r.poDate),
        r.vendorName,
        r.vendorGstin ?? "",
        r.status,
        levelLabel,
        r.financeStatus,
        r.gstVerified ? "Yes" : "No",
        r.subtotal !== null ? r.subtotal.toFixed(2) : "",
        r.taxAmount !== null ? r.taxAmount.toFixed(2) : "",
        r.documentTotal.toFixed(2),
        r.calculatedTotal.toFixed(2),
        r.creatorName,
        r.deciderName,
        createdIst,
      ]
        .map(escapeCsvCell)
        .join(",")
    );
  }

  return lines.join("\r\n");
}
