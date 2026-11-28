"use client";

import Link from "next/link";
import { FormEvent, useCallback, useEffect, useState } from "react";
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

interface Pagination {
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

const STATUS_OPTIONS: Array<{ value: "" | POStatus; label: string }> = [
  { value: "", label: "All Statuses" },
  { value: "DRAFT", label: "Draft" },
  { value: "SUBMITTED", label: "Submitted" },
  { value: "APPROVED", label: "Approved" },
  { value: "REJECTED", label: "Rejected" },
];

function POListContent({ user }: { user: SessionUser }) {
  const [items, setItems] = useState<POListItem[]>([]);
  const [pagination, setPagination] = useState<Pagination>({
    page: 1,
    limit: 10,
    total: 0,
    totalPages: 1,
  });
  const [statusFilter, setStatusFilter] = useState<"" | POStatus>("");
  const [fromDate, setFromDate] = useState("");
  const [toDate, setToDate] = useState("");
  const [searchInput, setSearchInput] = useState("");
  const [activeSearch, setActiveSearch] = useState("");
  const [page, setPage] = useState(1);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const loadList = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams({
        page: String(page),
        limit: "10",
      });
      if (statusFilter) params.set("status", statusFilter);
      if (activeSearch) params.set("search", activeSearch);
      if (fromDate) params.set("fromDate", fromDate);
      if (toDate) params.set("toDate", toDate);

      const res = await fetch(`/api/pos?${params.toString()}`, {
        cache: "no-store",
      });
      if (!res.ok) {
        const j = (await res.json()) as { error?: string };
        throw new Error(j.error || "Unable to load purchase orders.");
      }
      const data = (await res.json()) as {
        items: POListItem[];
        pagination: Pagination;
      };
      setItems(data.items);
      setPagination(data.pagination);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load purchase orders."
      );
    } finally {
      setLoading(false);
    }
  }, [page, statusFilter, activeSearch, fromDate, toDate]);

  const exportParams = new URLSearchParams({ format: "csv" });
  if (statusFilter) exportParams.set("status", statusFilter);
  if (activeSearch) exportParams.set("search", activeSearch);
  if (fromDate) exportParams.set("fromDate", fromDate);
  if (toDate) exportParams.set("toDate", toDate);
  const csvExportUrl = `/api/pos/export?${exportParams.toString()}`;
  const jsonExportUrl = `/api/pos/export?${new URLSearchParams({
    ...Object.fromEntries(exportParams.entries()),
    format: "json",
  }).toString()}`;

  useEffect(() => {
    void loadList();
  }, [loadList]);

  function handleSearchSubmit(e: FormEvent) {
    e.preventDefault();
    setPage(1);
    setActiveSearch(searchInput.trim());
  }

  const hasActiveFilters = Boolean(
    activeSearch || statusFilter || fromDate || toDate
  );
  const canCreate = user.permissions.includes("po:create");

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#1E3A8A]">
            Purchase Orders
          </h1>
          <p className="mt-1 text-sm text-slate-600">
            Search, filter, export, and review purchase orders according to your
            role.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <a
            href={csvExportUrl}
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
          <a
            href={jsonExportUrl}
            className="inline-flex h-10 items-center gap-1.5 rounded-lg border border-[#DBEAFE] bg-white px-3.5 text-xs font-semibold text-[#1E3A8A] shadow-xs hover:bg-[#EFF6FF]"
          >
            Export JSON
          </a>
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
              New PO
            </Link>
          )}
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#DBEAFE] bg-white p-4 shadow-xs">
        <form
          onSubmit={handleSearchSubmit}
          className="flex min-w-[240px] flex-1 items-center gap-2"
        >
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search by PO number or vendor name..."
            className="h-10 w-full rounded-lg border border-slate-300 bg-white px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E40AF] focus:outline-none"
          />
          <button
            type="submit"
            className="h-10 shrink-0 rounded-lg bg-[#1E40AF] px-4 text-xs font-semibold text-white hover:bg-[#1E3A8A]"
          >
            Search
          </button>
        </form>

        <div className="flex flex-wrap items-center gap-2">
          <input
            type="date"
            aria-label="From date"
            value={fromDate}
            onChange={(e) => {
              setFromDate(e.target.value);
              setPage(1);
            }}
            className="h-10 rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-xs text-slate-900 focus:border-[#1E40AF] focus:outline-none"
          />
          <span className="text-xs font-medium text-slate-400">to</span>
          <input
            type="date"
            aria-label="To date"
            value={toDate}
            onChange={(e) => {
              setToDate(e.target.value);
              setPage(1);
            }}
            className="h-10 rounded-lg border border-slate-300 bg-white px-2.5 font-mono text-xs text-slate-900 focus:border-[#1E40AF] focus:outline-none"
          />
          <label
            htmlFor="status-filter"
            className="sr-only"
          >
            Filter by status
          </label>
          <select
            id="status-filter"
            value={statusFilter}
            onChange={(e) => {
              setStatusFilter(e.target.value as "" | POStatus);
              setPage(1);
            }}
            className="h-10 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-800 focus:border-[#1E40AF] focus:outline-none"
          >
            {STATUS_OPTIONS.map((opt) => (
              <option key={opt.label} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
          {hasActiveFilters && (
            <button
              type="button"
              onClick={() => {
                setSearchInput("");
                setActiveSearch("");
                setStatusFilter("");
                setFromDate("");
                setToDate("");
                setPage(1);
              }}
              className="h-10 rounded-lg border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-600 hover:bg-slate-100 hover:text-slate-900"
            >
              Reset
            </button>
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

      <div className="overflow-hidden rounded-xl border border-[#DBEAFE] bg-white shadow-xs">
        {loading ? (
          <div className="space-y-3 p-6">
            {Array.from({ length: 5 }).map((_, i) => (
              <div
                key={i}
                className="h-10 animate-pulse rounded-lg bg-slate-100"
              />
            ))}
          </div>
        ) : items.length === 0 ? (
          <div className="p-12 text-center">
            <p className="text-sm font-semibold text-slate-800">
              No matching purchase orders found.
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Try adjusting your search query, date range, or status filter.
            </p>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="min-w-full divide-y divide-slate-200 text-sm">
                <thead className="bg-[#F8FAFC] text-left text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  <tr>
                    <th className="px-5 py-3">PO Number</th>
                    <th className="px-5 py-3">Vendor</th>
                    <th className="px-5 py-3">PO Date</th>
                    <th className="px-5 py-3">Creator</th>
                    <th className="px-5 py-3 text-right">Items</th>
                    <th className="px-5 py-3 text-right">Document Total</th>
                    <th className="px-5 py-3">Status</th>
                    <th className="px-5 py-3 text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {items.map((po) => (
                    <tr key={po.id} className="hover:bg-[#EFF6FF]/50">
                      <td className="whitespace-nowrap px-5 py-3 font-mono text-xs font-semibold text-[#1E3A8A]">
                        {po.poNumber}
                      </td>
                      <td className="px-5 py-3 font-medium text-slate-800">
                        {po.vendorName}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3 font-mono text-xs text-slate-600">
                        {formatDisplayDate(po.poDate)}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3 text-xs text-slate-600">
                        {po.creator?.name ?? "—"}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3 text-right font-mono text-xs text-slate-600 tabular-nums">
                        {po.lineItemCount}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3 text-right font-mono text-xs font-semibold text-slate-900 tabular-nums">
                        {formatINR(po.documentTotal)}
                        {!po.totalsMatch && (
                          <span className="ml-1.5 rounded border border-rose-200 bg-rose-50 px-1.5 py-0.5 text-[10px] font-semibold text-rose-800">
                            Mismatch
                          </span>
                        )}
                      </td>
                      <td className="whitespace-nowrap px-5 py-3">
                        <StatusBadge status={po.status} />
                      </td>
                      <td className="whitespace-nowrap px-5 py-3 text-right">
                        <Link
                          href={`/dashboard/pos/${po.id}`}
                          className="inline-flex items-center rounded-md px-2 py-1 text-xs font-semibold text-[#1E40AF] hover:bg-[#EFF6FF]"
                        >
                          View &rarr;
                        </Link>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-between border-t border-[#DBEAFE] bg-[#F8FAFC] px-5 py-3 text-xs text-slate-600">
              <span>
                Page <strong className="font-mono text-[#1E3A8A]">{pagination.page}</strong> of{" "}
                <strong className="font-mono text-[#1E3A8A]">{pagination.totalPages}</strong>{" "}
                <span className="font-mono text-slate-500">
                  ({pagination.total} total)
                </span>
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={pagination.page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                  className="h-8 rounded-lg border border-slate-300 bg-white px-3 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:cursor-not-allowed disabled:opacity-40"
                >
                  Previous
                </button>
                <button
                  type="button"
                  disabled={pagination.page >= pagination.totalPages}
                  onClick={() =>
                    setPage((p) => Math.min(pagination.totalPages, p + 1))
                  }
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

export default function POListPage() {
  return (
    <DashboardShell>{(user) => <POListContent user={user} />}</DashboardShell>
  );
}
