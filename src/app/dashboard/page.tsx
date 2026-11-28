"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { DashboardShell, type SessionUser } from "@/components/DashboardShell";
import { StatusBadge, type POStatus } from "@/components/StatusBadge";
import type { POAnalyticsReport } from "@/lib/analytics";
import { formatDisplayDate, formatINR } from "@/lib/po-validation";

interface POListItem {
  id: string;
  poNumber: string;
  poDate: string;
  vendorName: string;
  documentTotal: number;
  status: POStatus;
  requiredApprovalLevels: number;
  currentApprovalLevel: number;
  financeStatus: string;
  creatorId: string;
}

const ROLE_HEADLINES: Record<
  SessionUser["role"],
  { title: string; subtitle: string; queueTitle: string }
> = {
  ADMIN: {
    title: "Admin Command Center",
    subtitle:
      "Organization-wide spend analytics, high-value L2 approvals, and immutable audit oversight.",
    queueTitle: "Recent & Actionable Purchase Orders",
  },
  PROCUREMENT: {
    title: "Procurement Workspace",
    subtitle:
      "Track your drafts, PDF reconciliations, approval turnaround, and vendor orders.",
    queueTitle: "Your Recent Purchase Orders",
  },
  APPROVER: {
    title: "Approver Queue",
    subtitle:
      "Review submitted Purchase Orders awaiting Level 1 approval with overdue alerts.",
    queueTitle: "Purchase Orders Awaiting Your Decision",
  },
  FINANCE: {
    title: "Finance & GST Review Desk",
    subtitle:
      "Monitor GST verification rates, vendor spend, and pending financial reviews.",
    queueTitle: "Purchase Orders for Finance & GST Review",
  },
};

function OverviewContent({ user }: { user: SessionUser }) {
  const [items, setItems] = useState<POListItem[]>([]);
  const [analytics, setAnalytics] = useState<POAnalyticsReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function load() {
      setLoading(true);
      setError(null);
      try {
        const statusParam = user.role === "APPROVER" ? "&status=SUBMITTED" : "";
        const [analyticsRes, listRes] = await Promise.all([
          fetch("/api/analytics", { cache: "no-store" }),
          fetch(`/api/pos?page=1&limit=8${statusParam}`, { cache: "no-store" }),
        ]);

        if (!analyticsRes.ok || !listRes.ok) {
          throw new Error("Unable to load dashboard analytics.");
        }

        const aJson = (await analyticsRes.json()) as {
          analytics: POAnalyticsReport;
        };
        const lJson = (await listRes.json()) as { items: POListItem[] };

        if (active) {
          setAnalytics(aJson.analytics);
          setItems(lJson.items);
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
      ? items.filter(
          (po) => po.financeStatus === "PENDING" || po.status === "SUBMITTED"
        )
      : user.role === "APPROVER"
        ? items.filter(
            (po) => po.status === "SUBMITTED" && po.creatorId !== user.id
          )
        : items;

  const displayItems = roleFilteredItems.length > 0 ? roleFilteredItems : items;
  const s = analytics?.summary;
  const maxTrendCount = Math.max(
    1,
    ...(analytics?.monthlyTrends.map((m) => m.createdCount) ?? [1])
  );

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
          <a
            href="/api/pos/export?format=csv"
            className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            Export CSV
          </a>
          {canReadAudit && (
            <Link
              href="/dashboard/audit"
              className="rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50"
            >
              Audit Logs
            </Link>
          )}
          {canCreate && (
            <Link
              href="/dashboard/pos/new"
              className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800"
            >
              + Create PO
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

      {/* Overdue Approvals Alert */}
      {analytics && analytics.overdueApprovals.count > 0 && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-sm font-semibold text-rose-900">
              {analytics.overdueApprovals.count} Overdue Approval
              {analytics.overdueApprovals.count > 1 ? "s" : ""} (waiting &gt;{" "}
              {analytics.overdueApprovals.thresholdHours}h)
            </p>
            <Link
              href="/dashboard/pos?status=SUBMITTED"
              className="text-xs font-semibold text-rose-800 hover:underline"
            >
              Review pending POs &rarr;
            </Link>
          </div>
          <ul className="mt-2 flex flex-wrap gap-2 text-xs">
            {analytics.overdueApprovals.items.slice(0, 4).map((o) => (
              <li key={o.id}>
                <Link
                  href={`/dashboard/pos/${o.id}`}
                  className="inline-flex items-center gap-1.5 rounded-md border border-rose-200 bg-white px-2.5 py-1 font-mono text-rose-800 hover:bg-rose-100"
                >
                  <span>{o.poNumber}</span>
                  <span className="text-[10px] text-rose-600">
                    ({o.hoursWaiting}h • L{o.currentApprovalLevel}/{o.requiredApprovalLevels})
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
        {[
          { label: "Total POs", value: s?.total ?? 0, tone: "text-slate-900" },
          { label: "Drafts", value: s?.draft ?? 0, tone: "text-slate-700" },
          {
            label: "Pending Approval",
            value: s ? `${s.submitted} (L1:${s.pendingL1} L2:${s.pendingL2})` : "0",
            tone: "text-amber-700",
          },
          {
            label: "Pending Finance",
            value: s?.pendingFinance ?? 0,
            tone: "text-blue-700",
          },
          {
            label: "Approved Value",
            value: formatINR(s?.totalApprovedValue ?? 0),
            tone: "text-emerald-800",
          },
          {
            label: "Avg Turnaround",
            value:
              analytics?.approvalTurnaround.averageHours !== null &&
              analytics?.approvalTurnaround.averageHours !== undefined
                ? `${analytics.approvalTurnaround.averageHours}h`
                : "—",
            tone: "text-slate-900",
          },
        ].map((card) => (
          <div
            key={card.label}
            className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm"
          >
            <p className="text-[11px] font-semibold uppercase tracking-wide text-slate-500">
              {card.label}
            </p>
            <p className={`mt-2 text-lg font-bold ${card.tone}`}>
              {loading ? "—" : card.value}
            </p>
          </div>
        ))}
      </div>

      {/* Analytics Row: Monthly Trends, Vendor Spend, Finance Verification */}
      {analytics && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {/* Monthly PO Trends */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-sm font-semibold text-slate-900">
              Monthly PO Trends
            </h2>
            {analytics.monthlyTrends.length === 0 ? (
              <p className="mt-3 text-xs text-slate-500">No trend data yet.</p>
            ) : (
              <div className="mt-3 space-y-2.5">
                {analytics.monthlyTrends.slice(-6).map((m) => (
                  <div key={m.month} className="space-y-1 text-xs">
                    <div className="flex justify-between">
                      <span className="font-mono font-semibold text-slate-700">
                        {m.month}
                      </span>
                      <span className="text-slate-600">
                        {m.createdCount} created • {m.approvedCount} approved (
                        {formatINR(m.approvedValue)})
                      </span>
                    </div>
                    <div className="h-2 w-full overflow-hidden rounded-full bg-slate-100">
                      <div
                        className="h-full rounded-full bg-slate-900"
                        style={{
                          width: `${Math.max(8, Math.round((m.createdCount / maxTrendCount) * 100))}%`,
                        }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Vendor-Wise Spending */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-sm font-semibold text-slate-900">
              Top Vendor Spending
            </h2>
            {analytics.vendorSpending.length === 0 ? (
              <p className="mt-3 text-xs text-slate-500">No vendor spend yet.</p>
            ) : (
              <ul className="mt-3 divide-y divide-slate-100 text-xs">
                {analytics.vendorSpending.slice(0, 5).map((v) => (
                  <li
                    key={v.vendorName}
                    className="flex items-center justify-between py-2"
                  >
                    <div>
                      <p className="font-semibold text-slate-800">
                        {v.vendorName}
                      </p>
                      <p className="text-[11px] text-slate-500">
                        {v.poCount} PO{v.poCount > 1 ? "s" : ""}
                      </p>
                    </div>
                    <div className="text-right font-mono">
                      <p className="font-semibold text-emerald-800">
                        {formatINR(v.approvedValue)}
                      </p>
                      <p className="text-[10px] text-slate-400">
                        Total: {formatINR(v.totalValue)}
                      </p>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Finance Verification Statistics */}
          <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="text-sm font-semibold text-slate-900">
              Finance Verification Stats
            </h2>
            <dl className="mt-3 grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-lg bg-emerald-50 p-3">
                <dt className="text-emerald-700">Verified</dt>
                <dd className="mt-1 text-lg font-bold text-emerald-900">
                  {analytics.financeStats.verified}
                </dd>
              </div>
              <div className="rounded-lg bg-amber-50 p-3">
                <dt className="text-amber-700">Pending</dt>
                <dd className="mt-1 text-lg font-bold text-amber-900">
                  {analytics.financeStats.pending}
                </dd>
              </div>
              <div className="rounded-lg bg-rose-50 p-3">
                <dt className="text-rose-700">Rejected</dt>
                <dd className="mt-1 text-lg font-bold text-rose-900">
                  {analytics.financeStats.rejected}
                </dd>
              </div>
              <div className="rounded-lg bg-slate-100 p-3">
                <dt className="text-slate-600">GST Verified</dt>
                <dd className="mt-1 text-lg font-bold text-slate-900">
                  {analytics.financeStats.gstVerifiedCount}
                </dd>
              </div>
            </dl>
            <p className="mt-3 text-xs text-slate-500">
              Verification clearance rate:{" "}
              <strong className="text-slate-900">
                {analytics.financeStats.verificationRatePercent}%
              </strong>
            </p>
          </div>
        </div>
      )}

      {/* Recent / Actionable PO Queue */}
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
