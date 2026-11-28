"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { FormEvent, useCallback, useEffect, useState } from "react";
import { DashboardShell, type SessionUser } from "@/components/DashboardShell";
import { StatusBadge, type POStatus } from "@/components/StatusBadge";
import {
  computeGrandTotalPaise,
  LineItemEditor,
  type EditableLineItem,
} from "@/components/LineItemEditor";
import {
  PODocumentsPanel,
  type PODocumentItem,
} from "@/components/PODocumentsPanel";
import {
  POValidationPanel,
  type ValidationRunItem,
} from "@/components/POValidationPanel";
import {
  FinanceReviewPanel,
  type ApprovalStepItem,
} from "@/components/FinanceReviewPanel";
import type { StructuredPOExtraction } from "@/lib/po-structured-parser";
import { formatDisplayDate, formatINR } from "@/lib/po-validation";

interface AuditEntry {
  id: string;
  action: string;
  metadata: Record<string, unknown> | null;
  createdAt: string;
  actor: { id: string; name: string; email: string; role: string } | null;
}

interface PODetail {
  id: string;
  poNumber: string;
  poDate: string;
  vendorName: string;
  vendorAddress?: string | null;
  vendorGstin?: string | null;
  subtotal?: number | null;
  taxRate?: number | null;
  taxAmount?: number | null;
  documentTotal: number;
  calculatedTotal: number;
  totalsMatch: boolean;
  status: POStatus;
  rejectionReason: string | null;
  lastValidationStatus?: "PASS" | "WARNING" | "FAIL" | null;
  lastValidatedAt?: string | null;
  requiredApprovalLevels?: number;
  currentApprovalLevel?: number;
  financeStatus?: string;
  gstVerified?: boolean;
  financeNotes?: string | null;
  financeReviewedAt?: string | null;
  submittedAt: string | null;
  decidedAt: string | null;
  creatorId: string;
  creator: { id: string; name: string; email: string } | null;
  decidedBy: { id: string; name: string; email: string } | null;
  financeReviewedBy?: { id: string; name: string; email: string } | null;
  approvalSteps?: ApprovalStepItem[];
  lineItems: Array<{
    id: string;
    sku: string | null;
    description: string;
    quantity: number;
    unitPrice: number;
    totalAmount: number;
    sortOrder: number;
  }>;
  documents?: PODocumentItem[];
  validationRuns?: ValidationRunItem[];
  auditLogs: AuditEntry[];
}

function PODetailContent({ user }: { user: SessionUser }) {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const poId = params.id;

  const [po, setPo] = useState<PODetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Editable state
  const [poNumber, setPoNumber] = useState("");
  const [poDate, setPoDate] = useState("");
  const [vendorName, setVendorName] = useState("");
  const [vendorGstin, setVendorGstin] = useState("");
  const [subtotal, setSubtotal] = useState("");
  const [taxRate, setTaxRate] = useState("");
  const [taxAmount, setTaxAmount] = useState("");
  const [documentTotal, setDocumentTotal] = useState("");
  const [lineItems, setLineItems] = useState<EditableLineItem[]>([]);

  // Reject modal state
  const [showRejectModal, setShowRejectModal] = useState(false);
  const [rejectReason, setRejectReason] = useState("");

  const syncForm = useCallback((data: PODetail) => {
    setPo(data);
    setPoNumber(data.poNumber);
    setPoDate(data.poDate);
    setVendorName(data.vendorName);
    setVendorGstin(data.vendorGstin ?? "");
    setSubtotal(data.subtotal !== null && data.subtotal !== undefined ? data.subtotal.toFixed(2) : "");
    setTaxRate(data.taxRate !== null && data.taxRate !== undefined ? String(data.taxRate) : "");
    setTaxAmount(data.taxAmount !== null && data.taxAmount !== undefined ? data.taxAmount.toFixed(2) : "");
    setDocumentTotal(data.documentTotal.toFixed(2));
    setLineItems(
      data.lineItems.map((li) => ({
        sku: li.sku ?? "",
        description: li.description,
        quantity: String(li.quantity),
        unitPrice: li.unitPrice.toFixed(2),
      }))
    );
  }, []);

  const loadPO = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(`/api/pos/${poId}`, { cache: "no-store" });
      if (!res.ok) {
        const j = (await res.json()) as { error?: string };
        throw new Error(j.error || "Purchase Order not found.");
      }
      const data = (await res.json()) as { purchaseOrder: PODetail };
      syncForm(data.purchaseOrder);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load Purchase Order."
      );
    } finally {
      setLoading(false);
    }
  }, [poId, syncForm]);

  useEffect(() => {
    void loadPO();
  }, [loadPO]);

  if (loading) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-8 text-sm text-slate-500">
        Loading Purchase Order...
      </div>
    );
  }

  if (error || !po) {
    return (
      <div className="space-y-4 rounded-xl border border-rose-200 bg-rose-50 p-6">
        <p className="text-sm font-medium text-rose-700">
          {error || "Purchase Order not found."}
        </p>
        <Link
          href="/dashboard/pos"
          className="inline-flex rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white"
        >
          &larr; Back to Purchase Orders
        </Link>
      </div>
    );
  }

  const isOwner = po.creatorId === user.id;
  const isEditableStatus = po.status === "DRAFT" || po.status === "REJECTED";
  const canEdit =
    isEditableStatus &&
    (user.role === "ADMIN" || (user.role === "PROCUREMENT" && isOwner));
  const canDelete =
    po.status === "DRAFT" &&
    (user.role === "ADMIN" || (user.role === "PROCUREMENT" && isOwner));
  const canSubmit = canEdit;
  const hasApproveRole =
    user.role === "ADMIN" || user.role === "APPROVER";
  const activeLevel = po.currentApprovalLevel || 1;
  const totalLevels = po.requiredApprovalLevels || 1;
  const canDecideCurrentLevel =
    activeLevel === 2 ? user.role === "ADMIN" : hasApproveRole;
  const canDecide =
    po.status === "SUBMITTED" && canDecideCurrentLevel && !isOwner;
  const selfApprovalBlocked =
    po.status === "SUBMITTED" && hasApproveRole && isOwner;
  const canFinanceReview =
    user.role === "FINANCE" || user.role === "ADMIN";

  const grandTotalPaise = computeGrandTotalPaise(lineItems);

  async function handleSave(e: FormEvent) {
    e.preventDefault();
    setActionError(null);
    setActionSuccess(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/pos/${poId}`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          poNumber: poNumber.trim(),
          poDate,
          vendorName: vendorName.trim(),
          vendorGstin: vendorGstin.trim() || null,
          subtotal: subtotal.trim() !== "" ? Number(subtotal) : null,
          taxRate: taxRate.trim() !== "" ? Number(taxRate) : null,
          taxAmount: taxAmount.trim() !== "" ? Number(taxAmount) : null,
          documentTotal: Number(documentTotal),
          lineItems: lineItems.map((r) => ({
            sku: r.sku.trim() || undefined,
            description: r.description.trim(),
            quantity: Number(r.quantity),
            unitPrice: Number(r.unitPrice),
          })),
        }),
      });
      const data = (await res.json()) as {
        purchaseOrder?: PODetail;
        error?: string;
      };
      if (!res.ok || !data.purchaseOrder) {
        setActionError(data.error || "Failed to save changes.");
        return;
      }
      syncForm(data.purchaseOrder);
      setActionSuccess("Changes saved successfully.");
    } catch {
      setActionError("Network error while saving changes.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSubmitPO() {
    setActionError(null);
    setActionSuccess(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/pos/${poId}/submit`, { method: "POST" });
      const data = (await res.json()) as {
        purchaseOrder?: PODetail;
        error?: string;
      };
      if (!res.ok || !data.purchaseOrder) {
        setActionError(data.error || "Unable to submit Purchase Order.");
        return;
      }
      syncForm(data.purchaseOrder);
      setActionSuccess("Purchase Order submitted for approval.");
    } catch {
      setActionError("Network error while submitting Purchase Order.");
    } finally {
      setBusy(false);
    }
  }

  async function handleApprove() {
    setActionError(null);
    setActionSuccess(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/pos/${poId}/approve`, { method: "POST" });
      const data = (await res.json()) as {
        purchaseOrder?: PODetail;
        error?: string;
      };
      if (!res.ok || !data.purchaseOrder) {
        setActionError(data.error || "Unable to approve Purchase Order.");
        return;
      }
      syncForm(data.purchaseOrder);
      setActionSuccess("Purchase Order approved.");
    } catch {
      setActionError("Network error while approving Purchase Order.");
    } finally {
      setBusy(false);
    }
  }

  async function handleReject(e: FormEvent) {
    e.preventDefault();
    setActionError(null);
    setActionSuccess(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/pos/${poId}/reject`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reason: rejectReason.trim() }),
      });
      const data = (await res.json()) as {
        purchaseOrder?: PODetail;
        error?: string;
      };
      if (!res.ok || !data.purchaseOrder) {
        setActionError(data.error || "Unable to reject Purchase Order.");
        return;
      }
      syncForm(data.purchaseOrder);
      setShowRejectModal(false);
      setRejectReason("");
      setActionSuccess("Purchase Order rejected.");
    } catch {
      setActionError("Network error while rejecting Purchase Order.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (!window.confirm(`Delete draft PO ${po?.poNumber}? This cannot be undone.`)) {
      return;
    }
    setActionError(null);
    setBusy(true);
    try {
      const res = await fetch(`/api/pos/${poId}`, { method: "DELETE" });
      if (!res.ok) {
        const j = (await res.json()) as { error?: string };
        setActionError(j.error || "Unable to delete Purchase Order.");
        return;
      }
      router.push("/dashboard/pos");
    } catch {
      setActionError("Network error while deleting Purchase Order.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link
            href="/dashboard/pos"
            className="text-xs font-medium text-slate-500 hover:text-slate-800"
          >
            &larr; Back to Purchase Orders
          </Link>
          <div className="mt-1 flex items-center gap-3">
            <h1 className="font-mono text-2xl font-bold text-slate-900">
              {po.poNumber}
            </h1>
            <StatusBadge status={po.status} />
          </div>
          <p className="mt-1 text-xs text-slate-500">
            Created by <strong>{po.creator?.name ?? "Unknown"}</strong> (
            {po.creator?.email}) • PO Date:{" "}
            <strong>{formatDisplayDate(po.poDate)}</strong>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canSubmit && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSubmitPO()}
              className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
            >
              Submit for Approval
            </button>
          )}
          {canDelete && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleDelete()}
              className="rounded-lg border border-rose-300 bg-white px-4 py-2 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-60"
            >
              Delete Draft
            </button>
          )}
          {canDecide && (
            <>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleApprove()}
                className="rounded-lg bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-700 disabled:opacity-60"
              >
                Approve PO {totalLevels === 2 ? `(L${activeLevel}/${totalLevels})` : ""}
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={() => setShowRejectModal(true)}
                className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-60"
              >
                Reject PO
              </button>
            </>
          )}
        </div>
      </div>

      {selfApprovalBlocked && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-900">
          Separation of duties: You created this Purchase Order, so another
          authorized approver must approve or reject it.
        </div>
      )}

      {po.status === "REJECTED" && po.rejectionReason && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <p className="font-semibold">Rejection Reason</p>
          <p className="mt-1">{po.rejectionReason}</p>
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700"
        >
          {actionError}
        </div>
      )}

      {actionSuccess && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
          {actionSuccess}
        </div>
      )}

      <form onSubmit={handleSave} className="space-y-6">
        <div className="grid grid-cols-1 gap-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm sm:grid-cols-2">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500">
              PO Number
            </label>
            <input
              type="text"
              disabled={!canEdit}
              value={poNumber}
              onChange={(e) => setPoNumber(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 disabled:bg-slate-50 disabled:text-slate-600"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500">
              PO Date
            </label>
            <input
              type="date"
              disabled={!canEdit}
              value={poDate}
              onChange={(e) => setPoDate(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 disabled:bg-slate-50 disabled:text-slate-600"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500">
              Vendor Name
            </label>
            <input
              type="text"
              disabled={!canEdit}
              value={vendorName}
              onChange={(e) => setVendorName(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 disabled:bg-slate-50 disabled:text-slate-600"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500">
              Vendor GSTIN (Optional)
            </label>
            <input
              type="text"
              disabled={!canEdit}
              value={vendorGstin}
              onChange={(e) => setVendorGstin(e.target.value)}
              placeholder="27AAKCP1234F1Z5"
              className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 disabled:bg-slate-50 disabled:text-slate-600"
            />
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500">
                Subtotal (₹)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                disabled={!canEdit}
                value={subtotal}
                onChange={(e) => setSubtotal(e.target.value)}
                placeholder="Auto"
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm text-slate-900 disabled:bg-slate-50 disabled:text-slate-600"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500">
                GST (%)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                max="100"
                disabled={!canEdit}
                value={taxRate}
                onChange={(e) => setTaxRate(e.target.value)}
                placeholder="18"
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm text-slate-900 disabled:bg-slate-50 disabled:text-slate-600"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500">
                Tax (₹)
              </label>
              <input
                type="number"
                step="0.01"
                min="0"
                disabled={!canEdit}
                value={taxAmount}
                onChange={(e) => setTaxAmount(e.target.value)}
                placeholder="0.00"
                className="mt-1.5 w-full rounded-lg border border-slate-300 px-2.5 py-2 text-sm text-slate-900 disabled:bg-slate-50 disabled:text-slate-600"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-500">
                Document Total (₹)
              </label>
              {canEdit && grandTotalPaise > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    setDocumentTotal((grandTotalPaise / 100).toFixed(2))
                  }
                  className="text-xs font-semibold text-blue-700 hover:underline"
                >
                  Match Calculated ({formatINR(grandTotalPaise / 100)})
                </button>
              )}
            </div>
            <input
              type="number"
              step="0.01"
              min="0.01"
              disabled={!canEdit}
              value={documentTotal}
              onChange={(e) => setDocumentTotal(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 disabled:bg-slate-50 disabled:text-slate-600"
            />
          </div>
        </div>

        <LineItemEditor
          items={lineItems}
          onChange={setLineItems}
          disabled={!canEdit}
        />

        {canEdit && (
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={busy}
              className="rounded-lg border border-slate-900 bg-white px-5 py-2 text-sm font-semibold text-slate-900 hover:bg-slate-50 disabled:opacity-60"
            >
              {busy ? "Saving..." : "Save Changes"}
            </button>
          </div>
        )}
      </form>

      {/* Multi-Level Approval Routing & Finance Review */}
      <FinanceReviewPanel
        purchaseOrderId={po.id}
        poStatus={po.status}
        requiredApprovalLevels={totalLevels}
        currentApprovalLevel={po.currentApprovalLevel ?? 0}
        approvalSteps={po.approvalSteps ?? []}
        financeStatus={po.financeStatus ?? "NOT_REQUIRED"}
        gstVerified={po.gstVerified ?? false}
        financeNotes={po.financeNotes ?? null}
        financeReviewedBy={po.financeReviewedBy ?? null}
        canFinanceReview={canFinanceReview}
        onUpdated={loadPO}
      />

      {/* Mathematical Validation & PDF Reconciliation Dashboard */}
      <POValidationPanel
        purchaseOrderId={po.id}
        validationRuns={po.validationRuns ?? []}
        onValidated={loadPO}
      />

      {/* PDF Documents & Extraction */}
      <PODocumentsPanel
        purchaseOrderId={po.id}
        documents={po.documents ?? []}
        canEdit={canEdit}
        onDocumentsChanged={loadPO}
        onApplyExtracted={(sd: StructuredPOExtraction) => {
          if (sd.poNumber.value) setPoNumber(sd.poNumber.value);
          if (sd.poDate.value) setPoDate(sd.poDate.value);
          if (sd.vendorName.value) setVendorName(sd.vendorName.value);
          if (sd.gstin.value) setVendorGstin(sd.gstin.value);
          if (sd.subtotal.value !== null) setSubtotal(sd.subtotal.value.toFixed(2));
          if (sd.taxAmount.value !== null) setTaxAmount(sd.taxAmount.value.toFixed(2));
          if (sd.grandTotal.value !== null) {
            setDocumentTotal(sd.grandTotal.value.toFixed(2));
          }
          if (sd.lineItems.length > 0) {
            setLineItems(
              sd.lineItems.map((li) => ({
                sku: li.sku ?? "",
                description: li.description,
                quantity: String(li.quantity),
                unitPrice: li.unitPrice.toFixed(2),
              }))
            );
          }
          setActionSuccess(
            "Applied extracted values to the form. Please review and click Save Changes."
          );
        }}
      />

      {/* Audit & Approval History */}
      <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
        <h2 className="text-sm font-semibold text-slate-900">
          Approval &amp; Audit History
        </h2>
        {po.auditLogs.length === 0 ? (
          <p className="mt-2 text-xs text-slate-500">No audit events yet.</p>
        ) : (
          <ol className="mt-4 space-y-3 border-l-2 border-slate-200 pl-4">
            {po.auditLogs.map((entry) => {
              const reason =
                entry.metadata &&
                typeof entry.metadata.reason === "string"
                  ? entry.metadata.reason
                  : null;
              return (
                <li key={entry.id} className="text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-slate-100 px-2 py-0.5 font-mono font-semibold text-slate-800">
                      {entry.action}
                    </span>
                    <span className="font-medium text-slate-700">
                      {entry.actor
                        ? `${entry.actor.name} (${entry.actor.role})`
                        : "System"}
                    </span>
                    <span className="text-slate-400">
                      {new Date(entry.createdAt).toLocaleString("en-IN", {
                        timeZone: "Asia/Kolkata",
                      })}{" "}
                      IST
                    </span>
                  </div>
                  {reason && (
                    <p className="mt-1 text-rose-700">Remark: {reason}</p>
                  )}
                </li>
              );
            })}
          </ol>
        )}
      </div>

      {/* Reject Modal */}
      {showRejectModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <div className="w-full max-w-md rounded-xl bg-white p-6 shadow-xl">
            <h3 className="text-base font-bold text-slate-900">
              Reject Purchase Order {po.poNumber}
            </h3>
            <p className="mt-1 text-xs text-slate-600">
              A rejection reason is mandatory and will be recorded in the audit
              trail.
            </p>
            <form onSubmit={handleReject} className="mt-4 space-y-4">
              <textarea
                required
                minLength={3}
                rows={4}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="Explain what needs to be corrected..."
                className="w-full rounded-lg border border-slate-300 p-3 text-sm text-slate-900 focus:border-rose-600 focus:outline-none"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowRejectModal(false)}
                  className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy || rejectReason.trim().length < 3}
                  className="rounded-lg bg-rose-600 px-4 py-2 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
                >
                  {busy ? "Rejecting..." : "Confirm Rejection"}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}

export default function PODetailPage() {
  return (
    <DashboardShell>{(user) => <PODetailContent user={user} />}</DashboardShell>
  );
}
