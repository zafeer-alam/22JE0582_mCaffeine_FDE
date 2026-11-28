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
        const res = await fetch("/api/pos?page=1&limit=5", {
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
  }, []);

  const canCreate = user.permissions.includes("po:create");

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Dashboard Overview
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Signed in as <span className="font-medium">{user.name}</span> (
            {user.role}). Data below reflects your server-enforced access scope.
          </p>
        </div>
        {canCreate && (
          <Link
            href="/dashboard/pos/new"
            className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800"
          >
            + Create Purchase Order
          </Link>
        )}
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
            Recent Purchase Orders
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
            Loading recent purchase orders...
          </div>
        ) : items.length === 0 ? (
          <div className="p-8 text-center">
            <p className="text-sm text-slate-600">
              No purchase orders found in your scope yet.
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
                  <th className="px-5 py-3">PO Date</th>
                  <th className="px-5 py-3 text-right">Total</th>
                  <th className="px-5 py-3">Status</th>
                  <th className="px-5 py-3 text-right">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {items.map((po) => (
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
  return <DashboardShell>{(user) => <OverviewContent user={user} />}</DashboardShell>;
}
