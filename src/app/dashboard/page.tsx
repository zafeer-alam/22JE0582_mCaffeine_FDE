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

const FINANCE_BADGE: Record<string, string> = {
  VERIFIED: "bg-emerald-50 text-emerald-800 border-emerald-200",
  REJECTED: "bg-rose-50 text-rose-800 border-rose-200",
  PENDING: "bg-amber-50 text-amber-800 border-amber-200",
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
  const maxVendorValue = Math.max(
    1,
    ...(analytics?.vendorSpending.map((v) => v.totalValue) ?? [1])
  );

  const kpiCards = [
    {
      label: "Total POs",
      value: String(s?.total ?? 0),
      sub: `${s?.approved ?? 0} approved • ${s?.rejected ?? 0} rejected`,
      accent: "border-t-[#1E40AF]",
      tone: "text-[#1E3A8A]",
    },
    {
      label: "Drafts",
      value: String(s?.draft ?? 0),
      sub: "In preparation",
      accent: "border-t-slate-400",
      tone: "text-slate-800",
    },
    {
      label: "Pending Approval",
      value: String(s?.submitted ?? 0),
      sub: s ? `L1: ${s.pendingL1} • L2: ${s.pendingL2}` : "Awaiting sign-off",
      accent: "border-t-[#D97706]",
      tone: "text-[#B45309]",
    },
    {
      label: "Pending Finance",
      value: String(s?.pendingFinance ?? 0),
      sub: "GST & finance check",
      accent: "border-t-[#3B82F6]",
      tone: "text-[#1E40AF]",
    },
    {
      label: "Approved Value",
      value: formatINR(s?.totalApprovedValue ?? 0),
      sub: "Cleared spend",
      accent: "border-t-emerald-600",
      tone: "text-emerald-800",
    },
    {
      label: "Avg Turnaround",
      value:
        analytics?.approvalTurnaround.averageHours !== null &&
        analytics?.approvalTurnaround.averageHours !== undefined
          ? `${analytics.approvalTurnaround.averageHours}h`
          : "—",
      sub: `${analytics?.approvalTurnaround.sampleCount ?? 0} decided POs`,
      accent: "border-t-[#1E3A8A]",
      tone: "text-[#1E3A8A]",
    },
  ];

  return (
    <div className="space-y-6">
      {/* Header Row */}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#1E3A8A]">
            {headline.title}
          </h1>
          <p className="mt-1 text-sm text-slate-600">{headline.subtitle}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href="/api/pos/export?format=csv"
            className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[#DBEAFE] bg-white px-3.5 text-xs font-semibold text-[#1E3A8A] shadow-xs hover:bg-[#EFF6FF]"
          >
            <svg
              className="h-3.5 w-3.5"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
              <polyline points="7 10 12 15 17 10" />
              <line x1="12" y1="15" x2="12" y2="3" />
            </svg>
            Export CSV
          </a>
          {canReadAudit && (
            <Link
              href="/dashboard/audit"
              className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[#DBEAFE] bg-white px-3.5 text-xs font-semibold text-[#1E3A8A] shadow-xs hover:bg-[#EFF6FF]"
            >
              Audit Logs
            </Link>
          )}
          {canCreate && (
            <Link
              href="/dashboard/pos/new"
              className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-[#1E40AF] px-4 text-xs font-semibold text-white shadow-xs hover:bg-[#1E3A8A]"
            >
              <svg
                className="h-3.5 w-3.5"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2.5"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <line x1="12" y1="5" x2="12" y2="19" />
                <line x1="5" y1="12" x2="19" y2="12" />
              </svg>
              Create PO
            </Link>
          )}
        </div>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-800"
        >
          {error}
        </div>
      )}

      {/* Overdue Approvals Alert */}
      {analytics && analytics.overdueApprovals.count > 0 && (
        <div className="rounded-xl border border-rose-200 bg-rose-50/90 p-4 shadow-xs">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <svg
                className="h-4 w-4 shrink-0 text-[#DC2626]"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <circle cx="12" cy="12" r="10" />
                <line x1="12" y1="8" x2="12" y2="12" />
                <line x1="12" y1="16" x2="12.01" y2="16" />
              </svg>
              <p className="text-sm font-semibold text-rose-900">
                {analytics.overdueApprovals.count} Overdue Approval
                {analytics.overdueApprovals.count > 1 ? "s" : ""} (waiting &gt;{" "}
                {analytics.overdueApprovals.thresholdHours}h)
              </p>
            </div>
            <Link
              href="/dashboard/pos?status=SUBMITTED"
              className="text-xs font-semibold text-rose-800 hover:underline"
            >
              Review pending POs &rarr;
            </Link>
          </div>
          <ul className="mt-2.5 flex flex-wrap gap-2 text-xs">
            {analytics.overdueApprovals.items.slice(0, 4).map((o) => (
              <li key={o.id}>
                <Link
                  href={`/dashboard/pos/${o.id}`}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-200 bg-white px-2.5 py-1 font-mono text-rose-900 shadow-2xs hover:bg-rose-100"
                >
                  <span className="font-semibold">{o.poNumber}</span>
                  <span className="text-[10px] text-rose-700">
                    {o.hoursWaiting}h • L{o.currentApprovalLevel}/
                    {o.requiredApprovalLevels}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}

      {/* Primary KPI Grid */}
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
        {kpiCards.map((card) => (
          <div
            key={card.label}
            className={`rounded-xl border border-[#DBEAFE] border-t-4 ${card.accent} bg-white p-4 shadow-xs`}
          >
            <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
              {card.label}
            </p>
            <p
              className={`mt-2 truncate font-mono text-xl font-bold tabular-nums ${card.tone}`}
            >
              {loading ? "—" : card.value}
            </p>
            <p className="mt-1 truncate text-[11px] text-slate-500">
              {loading ? "Loading..." : card.sub}
            </p>
          </div>
        ))}
      </div>

      {/* Analytics Row: Monthly Trends, Vendor Spend, Finance Verification */}
      {analytics && (
        <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {/* Monthly PO Trends */}
          <div className="rounded-xl border border-[#DBEAFE] bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#1E3A8A]">
                Monthly PO Trends
              </h2>
              <span className="font-mono text-[11px] text-slate-500">
                Last 6 months
              </span>
            </div>
            {analytics.monthlyTrends.length === 0 ? (
              <p className="mt-4 text-xs text-slate-500">No trend data yet.</p>
            ) : (
              <div className="mt-4 space-y-3">
                {analytics.monthlyTrends.slice(-6).map((m) => {
                  const createdPct = Math.max(
                    8,
                    Math.round((m.createdCount / maxTrendCount) * 100)
                  );
                  const approvedPct =
                    m.createdCount > 0
                      ? Math.round((m.approvedCount / m.createdCount) * 100)
                      : 0;
                  return (
                    <div key={m.month} className="space-y-1 text-xs">
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono font-semibold text-[#1E3A8A]">
                          {m.month}
                        </span>
                        <span className="font-mono text-[11px] text-slate-600 tabular-nums">
                          {m.createdCount} created • {m.approvedCount} approved
                          ({formatINR(m.approvedValue)})
                        </span>
                      </div>
                      <div className="h-2.5 w-full overflow-hidden rounded-full bg-[#E9EEF6]">
                        <div
                          className="relative h-full overflow-hidden rounded-full bg-[#93C5FD]"
                          style={{ width: `${createdPct}%` }}
                        >
                          <div
                            className="h-full rounded-full bg-[#1E40AF]"
                            style={{ width: `${approvedPct}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  );
                })}
                <div className="flex items-center gap-4 pt-1 text-[11px] text-slate-500">
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-[#1E40AF]" />
                    Approved
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <span className="h-2 w-2 rounded-full bg-[#93C5FD]" />
                    Created
                  </span>
                </div>
              </div>
            )}
          </div>

          {/* Vendor-Wise Spending */}
          <div className="rounded-xl border border-[#DBEAFE] bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#1E3A8A]">
                Top Vendor Spending
              </h2>
              <span className="font-mono text-[11px] text-slate-500">
                Top 5
              </span>
            </div>
            {analytics.vendorSpending.length === 0 ? (
              <p className="mt-4 text-xs text-slate-500">
                No vendor spend yet.
              </p>
            ) : (
              <ul className="mt-4 space-y-3 text-xs">
                {analytics.vendorSpending.slice(0, 5).map((v) => {
                  const pct = Math.max(
                    6,
                    Math.round((v.totalValue / maxVendorValue) * 100)
                  );
                  return (
                    <li key={v.vendorName} className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="truncate font-semibold text-slate-800">
                            {v.vendorName}
                          </p>
                          <p className="text-[11px] text-slate-500">
                            {v.poCount} PO{v.poCount > 1 ? "s" : ""}
                          </p>
                        </div>
                        <div className="shrink-0 text-right font-mono tabular-nums">
                          <p className="font-semibold text-emerald-800">
                            {formatINR(v.approvedValue)}
                          </p>
                          <p className="text-[10px] text-slate-500">
                            Total: {formatINR(v.totalValue)}
                          </p>
                        </div>
                      </div>
                      <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#E9EEF6]">
                        <div
                          className="h-full rounded-full bg-[#D97706]"
                          style={{ width: `${pct}%` }}
                        />
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>

          {/* Finance Verification Statistics */}
          <div className="rounded-xl border border-[#DBEAFE] bg-white p-5 shadow-xs">
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-semibold text-[#1E3A8A]">
                Finance Verification Stats
              </h2>
              <span className="rounded-full bg-[#EFF6FF] px-2 py-0.5 font-mono text-[11px] font-semibold text-[#1E40AF]">
                {analytics.financeStats.verificationRatePercent}% cleared
              </span>
            </div>
            <dl className="mt-4 grid grid-cols-2 gap-3 text-xs">
              <div className="rounded-lg border border-emerald-100 bg-emerald-50/70 p-3">
                <dt className="font-medium text-emerald-800">Verified</dt>
                <dd className="mt-1 font-mono text-xl font-bold text-emerald-900 tabular-nums">
                  {analytics.financeStats.verified}
                </dd>
              </div>
              <div className="rounded-lg border border-amber-100 bg-amber-50/70 p-3">
                <dt className="font-medium text-amber-800">Pending</dt>
                <dd className="mt-1 font-mono text-xl font-bold text-amber-900 tabular-nums">
                  {analytics.financeStats.pending}
                </dd>
              </div>
              <div className="rounded-lg border border-rose-100 bg-rose-50/70 p-3">
                <dt className="font-medium text-rose-800">Rejected</dt>
                <dd className="mt-1 font-mono text-xl font-bold text-rose-900 tabular-nums">
                  {analytics.financeStats.rejected}
                </dd>
              </div>
              <div className="rounded-lg border border-[#DBEAFE] bg-[#EFF6FF]/60 p-3">
                <dt className="font-medium text-[#1E40AF]">GST Verified</dt>
                <dd className="mt-1 font-mono text-xl font-bold text-[#1E3A8A] tabular-nums">
                  {analytics.financeStats.gstVerifiedCount}
                </dd>
              </div>
            </dl>
            <div className="mt-4 space-y-1.5">
              <div className="flex items-center justify-between text-xs text-slate-600">
                <span>Verification clearance rate</span>
                <strong className="font-mono text-[#1E3A8A]">
                  {analytics.financeStats.verificationRatePercent}%
                </strong>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-[#E9EEF6]">
                <div
                  className="h-full rounded-full bg-emerald-600"
                  style={{
                    width: `${Math.min(100, analytics.financeStats.verificationRatePercent)}%`,
                  }}
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Recent / Actionable PO Queue */}
      <div className="overflow-hidden rounded-xl border border-[#DBEAFE] bg-white shadow-xs">
        <div className="flex items-center justify-between border-b border-[#DBEAFE] bg-[#F8FAFC] px-5 py-3.5">
          <h2 className="text-sm font-semibold text-[#1E3A8A]">
            {headline.queueTitle}
          </h2>
          <Link
            href="/dashboard/pos"
            className="text-xs font-semibold text-[#1E40AF] hover:underline"
          >
            View all POs &rarr;
          </Link>
        </div>

        {loading ? (
          <div className="space-y-3 p-5">
            {Array.from({ length: 4 }).map((_, i) => (
              <div
                key={i}
                className="h-10 animate-pulse rounded-lg bg-slate-100"
              />
            ))}
          </div>
        ) : displayItems.length === 0 ? (
          <div className="p-10 text-center">
            <p className="text-sm font-medium text-slate-700">
              No purchase orders currently in your queue.
            </p>
            {canCreate && (
              <Link
                href="/dashboard/pos/new"
                className="mt-3 inline-flex h-9 items-center rounded-lg bg-[#1E40AF] px-4 text-xs font-semibold text-white hover:bg-[#1E3A8A]"
              >
                Create your first PO
              </Link>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="min-w-full divide-y divide-slate-200 text-sm">
              <thead className="bg-[#F8FAFC] text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500">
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
                  <tr
                    key={po.id}
                    className="hover:bg-[#EFF6FF]/50"
                  >
                    <td className="whitespace-nowrap px-5 py-3 font-mono text-xs font-semibold text-[#1E3A8A]">
                      {po.poNumber}
                    </td>
                    <td className="px-5 py-3 font-medium text-slate-800">
                      {po.vendorName}
                    </td>
                    <td className="whitespace-nowrap px-5 py-3 font-mono text-xs text-slate-600">
                      {formatDisplayDate(po.poDate)}
                    </td>
                    <td className="whitespace-nowrap px-5 py-3 text-right font-mono text-xs font-semibold text-slate-900 tabular-nums">
                      {formatINR(po.documentTotal)}
                    </td>
                    <td className="whitespace-nowrap px-5 py-3 font-mono text-xs text-slate-600">
                      {po.status === "SUBMITTED"
                        ? `L${po.currentApprovalLevel || 1}/${po.requiredApprovalLevels || 1}`
                        : `L${po.requiredApprovalLevels || 1}`}
                    </td>
                    <td className="whitespace-nowrap px-5 py-3">
                      <span
                        className={`inline-flex rounded-full border px-2 py-0.5 text-[10px] font-semibold ${
                          FINANCE_BADGE[po.financeStatus] ??
                          "border-slate-200 bg-slate-100 text-slate-700"
                        }`}
                      >
                        {po.financeStatus}
                      </span>
                    </td>
                    <td className="whitespace-nowrap px-5 py-3">
                      <StatusBadge status={po.status} />
                    </td>
                    <td className="whitespace-nowrap px-5 py-3 text-right">
                      <Link
                        href={`/dashboard/pos/${po.id}`}
                        className="inline-flex items-center rounded-md px-2 py-1 text-xs font-semibold text-[#1E40AF] hover:bg-[#EFF6FF]"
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
