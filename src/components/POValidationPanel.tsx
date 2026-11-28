"use client";

import { useState } from "react";
import type { ValidationReport } from "@/lib/po-reconciliation";
import { formatINR } from "@/lib/po-validation";

export interface ValidationRunItem {
  id: string;
  triggerType: string;
  overallStatus: "PASS" | "WARNING" | "FAIL";
  mathStatus: "PASS" | "WARNING" | "FAIL";
  reconciliationStatus: "PASS" | "WARNING" | "FAIL";
  criticalCount: number;
  warningCount: number;
  report: ValidationReport;
  createdAt: string;
  triggeredBy: { id: string; name: string; email: string } | null;
}

const BADGE_STYLES: Record<"PASS" | "WARNING" | "FAIL", string> = {
  PASS: "bg-emerald-50 text-emerald-800 border-emerald-200",
  WARNING: "bg-amber-50 text-amber-800 border-amber-200",
  FAIL: "bg-rose-50 text-rose-800 border-rose-200",
};

const ROW_BG: Record<"PASS" | "WARNING" | "FAIL", string> = {
  PASS: "",
  WARNING: "bg-amber-50/50",
  FAIL: "bg-rose-50/60",
};

function formatValue(field: string, value: string | number | null): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "number") return formatINR(value);
  return String(value);
}

export function POValidationPanel({
  purchaseOrderId,
  validationRuns,
  onValidated,
}: {
  purchaseOrderId: string;
  validationRuns: ValidationRunItem[];
  onValidated: () => Promise<void>;
}) {
  const [validating, setValidating] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showHistory, setShowHistory] = useState(false);

  const latest = validationRuns[0] ?? null;
  const report = latest?.report ?? null;

  async function handleRevalidate() {
    setValidating(true);
    setError(null);
    try {
      const res = await fetch(`/api/pos/${purchaseOrderId}/validate`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(json.error || "Validation failed.");
        return;
      }
      await onValidated();
    } catch {
      setError("Network error while running validation.");
    } finally {
      setValidating(false);
    }
  }

  return (
    <section className="space-y-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2">
            <h2 className="text-sm font-semibold text-slate-900">
              Mathematical Validation &amp; PDF Reconciliation
            </h2>
            {latest && (
              <span
                className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold ${BADGE_STYLES[latest.overallStatus]}`}
              >
                {latest.overallStatus}
              </span>
            )}
          </div>
          <p className="mt-0.5 text-xs text-slate-500">
            Server-side math checks (qty × price, subtotal, GST, grand total)
            and side-by-side PDF reconciliation. Critical failures block
            submission.
          </p>
        </div>

        <button
          type="button"
          disabled={validating}
          onClick={() => void handleRevalidate()}
          className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
        >
          {validating
            ? "Validating..."
            : latest
              ? "Revalidate PO"
              : "Run Validation"}
        </button>
      </div>

      {error && (
        <div
          role="alert"
          className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
        >
          {error}
        </div>
      )}

      {!report ? (
        <p className="rounded-lg border border-dashed border-slate-200 p-5 text-center text-xs text-slate-500">
          No validation run recorded yet. Click <strong>Run Validation</strong>{" "}
          to verify math and reconcile against the uploaded PDF.
        </p>
      ) : (
        <div className="space-y-4">
          {/* Summary Cards */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="text-[10px] font-semibold uppercase text-slate-500">
                Math Validation
              </p>
              <span
                className={`mt-1 inline-flex rounded-full border px-2 py-0.5 text-xs font-semibold ${BADGE_STYLES[report.mathStatus]}`}
              >
                {report.mathStatus}
              </span>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="text-[10px] font-semibold uppercase text-slate-500">
                PDF Reconciliation
              </p>
              <span
                className={`mt-1 inline-flex rounded-full border px-2 py-0.5 text-xs font-semibold ${BADGE_STYLES[report.reconciliationStatus]}`}
              >
                {report.hasPdfDocument ? report.reconciliationStatus : "NO PDF"}
              </span>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="text-[10px] font-semibold uppercase text-slate-500">
                Critical Failures
              </p>
              <p
                className={`mt-1 text-lg font-bold ${
                  report.criticalCount > 0
                    ? "text-rose-700"
                    : "text-emerald-700"
                }`}
              >
                {report.criticalCount}
              </p>
            </div>
            <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
              <p className="text-[10px] font-semibold uppercase text-slate-500">
                Warnings
              </p>
              <p
                className={`mt-1 text-lg font-bold ${
                  report.warningCount > 0 ? "text-amber-700" : "text-slate-700"
                }`}
              >
                {report.warningCount}
              </p>
            </div>
          </div>

          {/* Discrepancies List */}
          {report.discrepancies.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                Detected Discrepancies ({report.discrepancies.length})
              </h3>
              <ul className="space-y-1.5">
                {report.discrepancies.map((d, idx) => (
                  <li
                    key={`${d.code}-${idx}`}
                    className={`rounded-lg border px-3 py-2 text-xs ${
                      d.severity === "FAIL"
                        ? "border-rose-200 bg-rose-50 text-rose-800"
                        : "border-amber-200 bg-amber-50 text-amber-900"
                    }`}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded bg-white/80 px-1.5 py-0.5 font-mono text-[10px] font-bold">
                        {d.severity}
                      </span>
                      <span className="font-mono text-[11px] font-semibold">
                        {d.code}
                      </span>
                      <span className="text-[11px] opacity-75">({d.field})</span>
                    </div>
                    <p className="mt-1">{d.message}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Side-by-Side Header & Financial Comparison */}
          {report.fieldComparisons.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                Side-by-Side: Entered PO vs. Extracted PDF
              </h3>
              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="min-w-full divide-y divide-slate-200 text-xs">
                  <thead className="bg-slate-50 text-left text-[11px] font-semibold uppercase text-slate-500">
                    <tr>
                      <th className="px-3 py-2">Field</th>
                      <th className="px-3 py-2">Entered PO</th>
                      <th className="px-3 py-2">Extracted PDF</th>
                      <th className="px-3 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {report.fieldComparisons.map((fc) => (
                      <tr key={fc.field} className={ROW_BG[fc.status]}>
                        <td className="px-3 py-2 font-medium text-slate-800">
                          {fc.label}
                        </td>
                        <td className="px-3 py-2 font-mono text-slate-900">
                          {formatValue(fc.field, fc.enteredValue)}
                        </td>
                        <td className="px-3 py-2 font-mono text-slate-700">
                          {formatValue(fc.field, fc.extractedValue)}
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${BADGE_STYLES[fc.status]}`}
                          >
                            {fc.status}
                          </span>
                          {fc.note && (
                            <span className="ml-2 text-[11px] text-slate-500">
                              {fc.note}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Line-Item Reconciliation Table */}
          {report.lineItemComparisons.length > 0 && (
            <div className="space-y-2">
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-600">
                Line-Item Reconciliation
              </h3>
              <div className="overflow-x-auto rounded-lg border border-slate-200">
                <table className="min-w-full divide-y divide-slate-200 text-xs">
                  <thead className="bg-slate-50 text-left text-[11px] font-semibold uppercase text-slate-500">
                    <tr>
                      <th className="px-3 py-2">SKU / Item</th>
                      <th className="px-3 py-2 text-right">Qty (PO / PDF)</th>
                      <th className="px-3 py-2 text-right">Price (PO / PDF)</th>
                      <th className="px-3 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {report.lineItemComparisons.map((lc, i) => (
                      <tr key={i} className={ROW_BG[lc.status]}>
                        <td className="px-3 py-2">
                          <span className="font-mono font-semibold text-slate-800">
                            {lc.sku ?? "—"}
                          </span>{" "}
                          <span className="text-slate-700">{lc.description}</span>
                          {lc.issue && (
                            <p className="mt-0.5 text-[11px] text-rose-700">
                              {lc.issue}
                            </p>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right font-mono">
                          {lc.enteredQty ?? "—"} / {lc.extractedQty ?? "—"}
                        </td>
                        <td className="px-3 py-2 text-right font-mono">
                          {lc.enteredUnitPrice !== null
                            ? formatINR(lc.enteredUnitPrice)
                            : "—"}{" "}
                          /{" "}
                          {lc.extractedUnitPrice !== null
                            ? formatINR(lc.extractedUnitPrice)
                            : "—"}
                        </td>
                        <td className="px-3 py-2">
                          <span
                            className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${BADGE_STYLES[lc.status]}`}
                          >
                            {lc.status}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {/* Validation History Toggle */}
          {validationRuns.length > 0 && (
            <div className="border-t border-slate-100 pt-2">
              <button
                type="button"
                onClick={() => setShowHistory((v) => !v)}
                className="text-xs font-medium text-slate-600 hover:text-slate-900 hover:underline"
              >
                {showHistory
                  ? "Hide validation history"
                  : `Show validation history (${validationRuns.length} runs)`}
              </button>
              {showHistory && (
                <ul className="mt-2 space-y-1.5 text-xs text-slate-600">
                  {validationRuns.map((run) => (
                    <li
                      key={run.id}
                      className="flex flex-wrap items-center justify-between gap-2 rounded bg-slate-50 px-3 py-1.5"
                    >
                      <div className="flex items-center gap-2">
                        <span
                          className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${BADGE_STYLES[run.overallStatus]}`}
                        >
                          {run.overallStatus}
                        </span>
                        <span className="font-mono text-[11px]">
                          {run.triggerType}
                        </span>
                        <span>
                          ({run.criticalCount} fail, {run.warningCount} warn)
                        </span>
                      </div>
                      <span className="text-[11px] text-slate-400">
                        {run.triggeredBy?.name ?? "System"} •{" "}
                        {new Date(run.createdAt).toLocaleString("en-IN", {
                          timeZone: "Asia/Kolkata",
                        })}{" "}
                        IST
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}
