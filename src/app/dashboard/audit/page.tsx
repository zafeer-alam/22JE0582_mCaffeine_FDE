"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { DashboardShell, type SessionUser } from "@/components/DashboardShell";

interface AuditRow {
  id: string;
  action: string;
  entityType: string;
  entityId: string | null;
  metadata: Record<string, unknown> | null;
  ipAddress: string | null;
  createdAt: string;
  actor: { id: string; name: string; email: string; role: string } | null;
  purchaseOrder: { id: string; poNumber: string; status: string } | null;
}

const ACTION_FILTERS = [
  "",
  "PO_CREATED",
  "PO_UPDATED",
  "PO_MANUAL_CORRECTION",
  "PO_SUBMITTED",
  "PO_APPROVED_L1",
  "PO_APPROVED",
  "PO_REJECTED",
  "FINANCE_VERIFIED",
  "FINANCE_REJECTED",
  "PO_VALIDATED",
  "PO_REVALIDATED",
  "PO_VALIDATION_FAILED",
  "PO_DOCUMENT_UPLOADED",
  "PO_EXPORTED",
  "LOGIN_SUCCESS",
  "LOGIN_FAILED",
];

function getActionBadgeClass(action: string): string {
  if (action.includes("APPROVED") || action.includes("VERIFIED")) {
    return "border-emerald-200 bg-emerald-50 text-emerald-900";
  }
  if (action.includes("REJECTED") || action.includes("FAILED")) {
    return "border-rose-200 bg-rose-50 text-rose-900";
  }
  if (action.includes("SUBMITTED") || action.includes("CORRECTION")) {
    return "border-amber-200 bg-amber-50 text-amber-900";
  }
  return "border-[#BFDBFE] bg-[#EFF6FF] text-[#1E40AF]";
}

function AuditContent({ user }: { user: SessionUser }) {
  const canRead = user.permissions.includes("audit:read");
  const [items, setItems] = useState<AuditRow[]>([]);
  const [actionFilter, setActionFilter] = useState("");
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadLogs = useCallback(async () => {
    if (!canRead) return;
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({ page: String(page), limit: "25" });
      if (actionFilter) params.set("action", actionFilter);
      const res = await fetch(`/api/audit-logs?${params.toString()}`, {
        cache: "no-store",
      });
      if (!res.ok) {
        const j = (await res.json()) as { error?: string };
        throw new Error(j.error || "Unable to load audit logs.");
      }
      const data = (await res.json()) as {
        items: AuditRow[];
        pagination: { total: number; totalPages: number };
      };
      setItems(data.items);
      setTotal(data.pagination.total);
      setTotalPages(data.pagination.totalPages);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load audit logs."
      );
    } finally {
      setLoading(false);
    }
  }, [canRead, page, actionFilter]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  if (!canRead) {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-6 shadow-xs">
        <h1 className="text-lg font-bold text-amber-900">Access Restricted</h1>
        <p className="mt-1 text-sm text-amber-800">
          Audit logs are restricted to ADMIN and FINANCE roles.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#1E3A8A]">
            Audit Trail &amp; Activity Logs
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Immutable record of logins, PO lifecycle transitions, validations,
            finance decisions, exports, and document uploads.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <label
            htmlFor="audit-action"
            className="text-xs font-semibold uppercase tracking-wide text-slate-600"
          >
            Action
          </label>
          <select
            id="audit-action"
            value={actionFilter}
            onChange={(e) => {
              setActionFilter(e.target.value);
              setPage(1);
            }}
            className="h-10 rounded-lg border border-slate-300 bg-white px-3 font-mono text-xs text-slate-900 focus:border-[#1E40AF] focus:outline-none"
          >
            {ACTION_FILTERS.map((a) => (
              <option key={a || "all"} value={a}>
                {a || "All Actions"}
              </option>
            ))}
          </select>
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

      <div className="overflow-hidden rounded-xl border border-[#DBEAFE] bg-white shadow-xs">
        {loading ? (
          <div className="space-y-3 p-6">
            {Array.from({ length: 6 }).map((_, i) => (
              <div
                key={i}
                className="h-9 animate-pulse rounded-lg bg-slate-100"
              />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500">
            No audit records found for this filter.
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-xs">
                <thead className="bg-[#F8FAFC] text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-4 py-3">Timestamp (IST)</th>
                    <th className="px-4 py-3">Action</th>
                    <th className="px-4 py-3">Actor</th>
                    <th className="px-4 py-3">PO</th>
                    <th className="px-4 py-3">Details</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map((row) => (
                    <tr key={row.id} className="hover:bg-[#EFF6FF]/50">
                      <td className="whitespace-nowrap px-4 py-2.5 font-mono text-slate-600 tabular-nums">
                        {new Date(row.createdAt).toLocaleString("en-IN", {
                          timeZone: "Asia/Kolkata",
                        })}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5">
                        <span
                          className={`inline-flex rounded-full border px-2 py-0.5 font-mono text-[10px] font-semibold ${getActionBadgeClass(row.action)}`}
                        >
                          {row.action}
                        </span>
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 text-slate-700">
                        {row.actor ? (
                          <span>
                            <strong className="font-semibold text-slate-900">
                              {row.actor.name}
                            </strong>{" "}
                            <span className="text-slate-500">
                              ({row.actor.role})
                            </span>
                          </span>
                        ) : (
                          "System / Anonymous"
                        )}
                      </td>
                      <td className="whitespace-nowrap px-4 py-2.5 font-mono">
                        {row.purchaseOrder ? (
                          <Link
                            href={`/dashboard/pos/${row.purchaseOrder.id}`}
                            className="font-semibold text-[#1E40AF] hover:underline"
                          >
                            {row.purchaseOrder.poNumber}
                          </Link>
                        ) : (
                          <span className="text-slate-400">—</span>
                        )}
                      </td>
                      <td className="max-w-xs truncate px-4 py-2.5 font-mono text-[11px] text-slate-500">
                        {row.metadata ? JSON.stringify(row.metadata) : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-between border-t border-[#DBEAFE] bg-[#F8FAFC] px-4 py-3 text-xs text-slate-600">
              <span>
                Page <strong className="font-mono text-[#1E3A8A]">{page}</strong>{" "}
                of{" "}
                <strong className="font-mono text-[#1E3A8A]">
                  {totalPages}
                </strong>{" "}
                <span className="font-mono text-slate-500">
                  ({total} events)
                </span>
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="h-8 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="h-8 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Next
                </button>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}

export default function AuditPage() {
  return (
    <DashboardShell>{(user) => <AuditContent user={user} />}</DashboardShell>
  );
}
