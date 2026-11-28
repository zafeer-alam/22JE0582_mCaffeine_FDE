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
  "LOGIN_SUCCESS",
  "LOGIN_FAILED",
];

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
      setError(err instanceof Error ? err.message : "Failed to load audit logs.");
    } finally {
      setLoading(false);
    }
  }, [canRead, page, actionFilter]);

  useEffect(() => {
    void loadLogs();
  }, [loadLogs]);

  if (!canRead) {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-6">
        <h1 className="text-lg font-bold text-amber-900">Access Restricted</h1>
        <p className="mt-1 text-sm text-amber-800">
          Audit logs are restricted to ADMIN and FINANCE roles.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Audit Trail &amp; Activity Logs
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Immutable record of logins, PO lifecycle transitions, validations,
            finance decisions, and document uploads.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <label
            htmlFor="audit-action"
            className="text-xs font-semibold uppercase text-slate-500"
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
            className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900"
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
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">
          {error}
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm">
        {loading ? (
          <div className="p-8 text-center text-sm text-slate-500">
            Loading audit trail...
          </div>
        ) : items.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500">
            No audit records found for this filter.
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-xs">
                <thead className="bg-slate-50 text-left text-[11px] font-semibold uppercase text-slate-500">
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
                    <tr key={row.id} className="hover:bg-slate-50">
                      <td className="whitespace-nowrap px-4 py-2.5 font-mono text-slate-600">
                        {new Date(row.createdAt).toLocaleString("en-IN", {
                          timeZone: "Asia/Kolkata",
                        })}
                      </td>
                      <td className="px-4 py-2.5">
                        <span className="rounded bg-slate-100 px-2 py-0.5 font-mono font-semibold text-slate-800">
                          {row.action}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-slate-700">
                        {row.actor
                          ? `${row.actor.name} (${row.actor.role})`
                          : "System / Anonymous"}
                      </td>
                      <td className="px-4 py-2.5 font-mono">
                        {row.purchaseOrder ? (
                          <Link
                            href={`/dashboard/pos/${row.purchaseOrder.id}`}
                            className="font-semibold text-blue-700 hover:underline"
                          >
                            {row.purchaseOrder.poNumber}
                          </Link>
                        ) : (
                          "—"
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

            <div className="flex items-center justify-between border-t border-slate-200 px-4 py-3 text-xs text-slate-600">
              <span>
                Page <strong>{page}</strong> of <strong>{totalPages}</strong> (
                {total} events)
              </span>
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="rounded border border-slate-300 px-3 py-1 disabled:opacity-40"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                  className="rounded border border-slate-300 px-3 py-1 disabled:opacity-40"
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
