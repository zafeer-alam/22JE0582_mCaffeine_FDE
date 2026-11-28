"use client";

import { FormEvent, useState } from "react";

export interface ApprovalStepItem {
  id: string;
  level: number;
  requiredRole: string;
  status: "PENDING" | "APPROVED" | "REJECTED";
  decidedAt: string | null;
  remark: string | null;
  decidedBy: { id: string; name: string; email: string } | null;
}

const STEP_STYLE: Record<ApprovalStepItem["status"], string> = {
  PENDING: "border-amber-200 bg-amber-50 text-amber-800",
  APPROVED: "border-emerald-200 bg-emerald-50 text-emerald-800",
  REJECTED: "border-rose-200 bg-rose-50 text-rose-800",
};

const FINANCE_STYLE: Record<string, string> = {
  NOT_REQUIRED: "border-slate-200 bg-slate-100 text-slate-600",
  PENDING: "border-amber-200 bg-amber-50 text-amber-800",
  VERIFIED: "border-emerald-200 bg-emerald-50 text-emerald-800",
  REJECTED: "border-rose-200 bg-rose-50 text-rose-800",
};

export function FinanceReviewPanel({
  purchaseOrderId,
  poStatus,
  requiredApprovalLevels,
  currentApprovalLevel,
  approvalSteps,
  financeStatus,
  gstVerified,
  financeNotes,
  financeReviewedBy,
  canFinanceReview,
  onUpdated,
}: {
  purchaseOrderId: string;
  poStatus: string;
  requiredApprovalLevels: number;
  currentApprovalLevel: number;
  approvalSteps: ApprovalStepItem[];
  financeStatus: string;
  gstVerified: boolean;
  financeNotes: string | null;
  financeReviewedBy: { id: string; name: string; email: string } | null;
  canFinanceReview: boolean;
  onUpdated: () => Promise<void>;
}) {
  const [gstChecked, setGstChecked] = useState(gstVerified);
  const [notes, setNotes] = useState(financeNotes ?? "");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState<string | null>(null);

  async function submitFinanceDecision(
    e: FormEvent,
    decision: "VERIFIED" | "REJECTED"
  ) {
    e.preventDefault();
    setError(null);
    setSuccess(null);
    if (decision === "REJECTED" && notes.trim().length < 3) {
      setError("Please provide finance rejection notes (at least 3 characters).");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch(`/api/pos/${purchaseOrderId}/finance-review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          decision,
          gstVerified: gstChecked,
          notes: notes.trim() || undefined,
        }),
      });
      const json = (await res.json()) as { error?: string };
      if (!res.ok) {
        setError(json.error || "Finance review failed.");
        return;
      }
      setSuccess(
        decision === "VERIFIED"
          ? "Finance & GST verification recorded."
          : "Finance rejection recorded."
      );
      await onUpdated();
    } catch {
      setError("Network error while submitting finance review.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
      {/* Multi-Level Approval Stepper */}
      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">
            Multi-Level Approval Routing
          </h2>
          <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-[11px] font-semibold text-slate-700">
            {requiredApprovalLevels === 2
              ? "High-Value (L1 + L2)"
              : "Standard (L1)"}
          </span>
        </div>
        <p className="text-xs text-slate-500">
          {poStatus === "SUBMITTED"
            ? `Currently awaiting Level ${currentApprovalLevel || 1} of ${requiredApprovalLevels} approval.`
            : poStatus === "APPROVED"
              ? "All required approval levels completed."
              : "Approval steps initialize when the PO is submitted."}
        </p>

        {approvalSteps.length === 0 ? (
          <p className="rounded-lg border border-dashed border-slate-200 p-4 text-xs text-slate-500">
            No active approval steps yet.
          </p>
        ) : (
          <ol className="space-y-2">
            {approvalSteps.map((step) => (
              <li
                key={step.id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 p-3 text-xs"
              >
                <div>
                  <p className="font-semibold text-slate-900">
                    Level {step.level} — {step.requiredRole}
                  </p>
                  <p className="text-[11px] text-slate-500">
                    {step.decidedBy
                      ? `${step.decidedBy.name} • ${step.decidedAt ? new Date(step.decidedAt).toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) : ""} IST`
                      : "Pending decision"}
                  </p>
                </div>
                <span
                  className={`rounded-full border px-2 py-0.5 text-[10px] font-semibold ${STEP_STYLE[step.status]}`}
                >
                  {step.status}
                </span>
              </li>
            ))}
          </ol>
        )}
      </section>

      {/* Finance & GST Review Module */}
      <section className="space-y-3 rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">
            Finance &amp; GST Review
          </h2>
          <span
            className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold ${FINANCE_STYLE[financeStatus] ?? FINANCE_STYLE.NOT_REQUIRED}`}
          >
            {financeStatus}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3 text-xs text-slate-600">
          <span>
            GST Verified:{" "}
            <strong className={gstVerified ? "text-emerald-700" : "text-slate-700"}>
              {gstVerified ? "Yes" : "No"}
            </strong>
          </span>
          {financeReviewedBy && (
            <span>
              Reviewed by: <strong>{financeReviewedBy.name}</strong>
            </span>
          )}
        </div>

        {financeNotes && (
          <p className="rounded-lg bg-slate-50 p-2.5 text-xs text-slate-700">
            <strong>Finance Notes:</strong> {financeNotes}
          </p>
        )}

        {error && (
          <p className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            {error}
          </p>
        )}
        {success && (
          <p className="rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
            {success}
          </p>
        )}

        {canFinanceReview && poStatus !== "DRAFT" && (
          <form className="space-y-3 border-t border-slate-100 pt-3">
            <label className="flex items-center gap-2 text-xs font-medium text-slate-700">
              <input
                type="checkbox"
                checked={gstChecked}
                onChange={(e) => setGstChecked(e.target.checked)}
                className="h-4 w-4 rounded border-slate-300"
              />
              GSTIN, tax rate, and tax amount verified
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Finance review notes (required if rejecting)..."
              className="w-full rounded-lg border border-slate-300 p-2.5 text-xs text-slate-900 focus:border-slate-900 focus:outline-none"
            />
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                disabled={submitting}
                onClick={(e) => void submitFinanceDecision(e, "VERIFIED")}
                className="rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
              >
                Mark Finance Verified
              </button>
              {poStatus !== "APPROVED" && (
                <button
                  type="button"
                  disabled={submitting}
                  onClick={(e) => void submitFinanceDecision(e, "REJECTED")}
                  className="rounded-lg bg-rose-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
                >
                  Reject (Finance)
                </button>
              )}
            </div>
          </form>
        )}
      </section>
    </div>
  );
}
