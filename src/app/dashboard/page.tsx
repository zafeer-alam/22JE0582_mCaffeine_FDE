"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { DashboardShell, type SessionUser } from "@/components/DashboardShell";
import { StatusBadge, type POStatus } from "@/components/StatusBadge";
import { formatDisplayDate, formatINR } from "@/lib/po-validation";

interface POListItem {
  id: string;
  poNumber: string;
  poDate: string;
  vendorName: string;
  documentTotal: number;
  calculatedTotal: number;
  totalsMatch: boolean;
  status: POStatus;
  requiredApprovalLevels: number;
  currentApprovalLevel: number;
  financeStatus: string;
  lastValidationStatus: string | null;
  creatorId: string;
  lineItemCount: number;
  creator?: { id: string; name: string; email: string } | null;
}

interface SummaryData {
  total: number;
  draft: number;
  submitted: number;
  approved: number;
  rejected: number;
  approvedValue: number;
}

const ROLE_HEADLINES: Record<
  SessionUser["role"],
  { title: string; subtitle: string; queueTitle: string }
> = {
  ADMIN: {
    title: "Admin Command Center",
    subtitle:
      "Full organizational visibility, high-value L2 approvals, and immutable audit oversight.",
    queueTitle: "Pending L2 / Submitted Purchase Orders",
  },
  PROCUREMENT: {
    title: "Procurement Workspace",
    subtitle:
      "Create drafts, upload PO PDFs, resolve reconciliation flags, and track approval status.",
    queueTitle: "Your Recent Purchase Orders",
  },
  APPROVER: {
    title: "Approver Queue",
    subtitle:
      "Review submitted Purchase Orders awaiting Level 1 approval with separation of duties.",
    queueTitle: "Purchase Orders Awaiting Your Decision",
  },
  FINANCE: {
    title: "Finance & GST Review Desk",
    subtitle:
      "Verify GST calculations, review validation discrepancies, and clear POs financially.",
    queueTitle: "Purchase Orders for Finance & GST Review",
  },
};

function OverviewContent({ user }: { user: SessionUser }) {
  const [items, setItems] = useState<POListItem[]>([]);
  const [summary, setSummary] = useState<SummaryData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const statusParam =
          user.role === "APPROVER" ? "&status=SUBMITTED" : "";
        const res = await fetch(`/api/pos?page=1&limit=10${statusParam}`, {
          cache: "no-store",
        });
        if (!res.ok) {
          const j = (await res.json()) as { error?: string };
          throw new Error(j.error || "Failed to load dashboard summary.");
        }
        const data = (await res.json()) as {
          items: POListItem[];
          summary: SummaryData;
        };
        if (active) {
          setItems(data.items);
          setSummary(data.summary);
        }
      } catch (err) {
        if (active) {
          setError(
            err instanceof Error ? err.message : "Unable to load dashboard."
          );
        }
      } finally {
        if (active) setLoading(false);
      }
    }
    void load();
    return () => {
      active = false;
    };
  }, [user.role]);

  const canCreate = user.permissions.includes("po:create");
  const canReadAudit = user.permissions.includes("audit:read");
  const headline = ROLE_HEADLINES[user.role];

  const roleFilteredItems =
    user.role === "FINANCE"
      ? items.filter((po) => po.financeStatus === "PENDING" || po.status === "SUBMITTED")
      : user.role === "APPROVER"
        ? items.filter((po) => po.status === "SUBMITTED" && po.creatorId !== user.id)
        : items;

  const displayItems = roleFilteredItems.length > 0 ? roleFilteredItems : items;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            {headline.title}
          </h1>
          <p className="mt-1 text-sm text-slate-600">{headline.subtitle}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {canReadAudit && (
            <Link
              href="/dashboard/audit"
              className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-700 hover:bg-slate-50"
            >
              Audit Logs
            </Link>
          )}
          {canCreate && (
            <Link
              href="/dashboard/pos/new"
              className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
            >
              + Create Purchase Order
            </Link>
          )}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700"
        >
          {error}
        </div>
      )}

      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
        {[
          { label: "Total Visible POs", value: summary?.total ?? 0, tone: "text-slate-900" },
          { label: "Drafts", value: summary?.draft ?? 0, tone: "text-slate-700" },
          { label: "Pending Approval", value: summary?.submitted ?? 0, tone: "text-amber-700" },
          { label: "Approved", value: summary?.approved ?? 0, tone: "text-emerald-700" },
          {
            label: "Approved Value",
            value: formatINR(summary?.approvedValue ?? 0),
            tone: "text-emerald-800",
          },
        ].map((card) => (
          <div
            key={card.label}
            className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
          >
            <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
              {card.label}
            </p>
            <p className={`mt-2 text-xl font-bold ${card.tone}`}>
              {loading ? "—" : card.value}
            </p>
          </div>
        ))}
      </div>

      <div className="rounded-xl border border-slate-200 bg-white shadow-sm">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-4">
          <h2 className="text-sm font-semibold text-slate-900">
            {headline.queueTitle}
          </h2>
          <Link
            href="/dashboard/pos"
            className="text-xs font-semibold text-slate-700 hover:text-slate-900"
          >
            View all &rarr;
          </Link>
        </div>

        {loading ? (
          <div className="p-6 text-sm text-slate-500">
            Loading purchase orders...
          </div>
        ) : displayItems.length === 0 ? (
          <div className="p-8 text-center">
            <p className="text-sm text-slate-600">
              No purchase orders currently in your queue.
            </p>
            {canCreate && (
              <Link
                href="/dashboard/pos/new"
                className="mt-3 inline-flex rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
              >
                Create your first PO
              </Link>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
                <tr>
                  <th className="px-5 py-3">PO Number</th>
                  <th className="px-5 py-3">Vendor</th>
                  <th className="px-5 py-3">Date</th>
                  <th className="px-5 py-3 text-right">Total</th>
                  <th className="px-5 py-3">Approval</th>
                  <th className="px-5 py-3">Finance</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {displayItems.slice(0, 8).map((po) => (
                  <tr key={po.id} className="hover:bg-slate-50">
                    <td className="px-5 py-3 font-mono font-semibold text-slate-900">
                      {po.poNumber}
                    </td>
                    <td className="px-5 py-3 text-slate-700">{po.vendorName}</td>
                    <td className="px-5 py-3 text-slate-600">
                      {formatDisplayDate(po.poDate)}
                    </td>
                    <td className="px-5 py-3 text-right font-mono font-medium text-slate-900">
                      {formatINR(po.documentTotal)}
                    </td>
                    <td className="px-5 py-3 text-xs text-slate-600">
                      {po.status === "SUBMITTED"
                        ? `L${po.currentApprovalLevel || 1}/${po.requiredApprovalLevels || 1}`
                        : `L${po.requiredApprovalLevels || 1}`}
                    </td>
                    <td className="px-5 py-3 text-xs font-medium text-slate-600">
                      {po.financeStatus}
                    </td>
                    <td className="px-5 py-3">
                      <StatusBadge status={po.status} />
                    </td>
                    <td className="px-5 py-3 text-right">
                      <Link
                        href={`/dashboard/pos/${po.id}`}
                        className="text-xs font-semibold text-slate-900 hover:underline"
                      >
                        Open &rarr;
                      </Link>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

export default function DashboardPage() {
  return (
    <DashboardShell>{(user) => <OverviewContent user={user} />}</DashboardShell>
  );
}
