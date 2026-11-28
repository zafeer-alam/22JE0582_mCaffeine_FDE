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
  submittedAt: string | null;
  decidedAt: string | null;
  creatorId: string;
  creator: { id: string; name: string; email: string } | null;
  decidedBy: { id: string; name: string; email: string } | null;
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
    setSubtotal(
      data.subtotal !== null && data.subtotal !== undefined
        ? data.subtotal.toFixed(2)
        : ""
    );
    setTaxRate(
      data.taxRate !== null && data.taxRate !== undefined
        ? String(data.taxRate)
        : ""
    );
    setTaxAmount(
      data.taxAmount !== null && data.taxAmount !== undefined
        ? data.taxAmount.toFixed(2)
        : ""
    );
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
      <div className="space-y-4">
        <div className="h-10 w-64 animate-pulse rounded-lg bg-slate-200" />
        <div className="h-64 animate-pulse rounded-xl border border-[#DBEAFE] bg-white" />
      </div>
    );
  }

  if (error || !po) {
    return (
      <div className="space-y-4 rounded-xl border border-rose-200 bg-rose-50 p-6">
        <p className="text-sm font-medium text-rose-800">
          {error || "Purchase Order not found."}
        </p>
        <Link
          href="/dashboard/pos"
          className="inline-flex h-9 items-center rounded-lg bg-[#1E40AF] px-4 text-xs font-semibold text-white hover:bg-[#1E3A8A]"
        >
          &larr; Back to Purchase Orders
        </Link>
      </div>
    );
  }

  const isOwner = po.creatorId === user.id;
  const isCreator = user.permissions.includes("po:create");
  const isApprover = user.permissions.includes("po:approve");
  const isEditableStatus = po.status === "DRAFT" || po.status === "REJECTED";

  // Assignment rules: only the PO's creator can edit/submit while DRAFT or REJECTED
  const canEdit = isEditableStatus && isCreator && isOwner;
  const canDelete = po.status === "DRAFT" && isCreator && isOwner;
  const canSubmit = canEdit;

  // Assignment rules: only an Approver who did NOT create the PO can approve or reject SUBMITTED POs
  const canDecide = po.status === "SUBMITTED" && isApprover && !isOwner;
  const selfApprovalBlocked = po.status === "SUBMITTED" && isApprover && isOwner;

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
      setActionSuccess(
        po?.status === "REJECTED"
          ? "Purchase Order resubmitted for approval."
          : "Purchase Order submitted for approval."
      );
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
      setActionSuccess("Purchase Order approved (final).");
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
      setActionSuccess("Purchase Order rejected and returned to creator.");
    } catch {
      setActionError("Network error while rejecting Purchase Order.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDelete() {
    if (
      !window.confirm(`Delete draft PO ${po?.poNumber}? This cannot be undone.`)
    ) {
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
      {/* Header & Primary Actions */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <Link
            href="/dashboard/pos"
            className="text-xs font-semibold text-slate-500 hover:text-[#1E40AF]"
          >
            &larr; Back to Purchase Orders
          </Link>
          <div className="mt-1 flex items-center gap-3">
            <h1 className="font-mono text-2xl font-bold text-[#1E3A8A]">
              {po.poNumber}
            </h1>
            <StatusBadge status={po.status} />
          </div>
          <p className="mt-1 text-xs text-slate-600">
            Created by <strong>{po.creator?.name ?? "Unknown"}</strong> (
            <span className="font-mono">{po.creator?.email}</span>) • PO Date:{" "}
            <strong className="font-mono">{formatDisplayDate(po.poDate)}</strong>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {canSubmit && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleSubmitPO()}
              className="h-10 rounded-lg bg-[#1E40AF] px-4 text-xs font-semibold text-white shadow-xs hover:bg-[#1E3A8A] disabled:opacity-60"
            >
              {po.status === "REJECTED"
                ? "Resubmit for Approval"
                : "Submit for Approval"}
            </button>
          )}
          {canDelete && (
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleDelete()}
              className="h-10 rounded-lg border border-rose-300 bg-white px-4 text-xs font-semibold text-rose-700 hover:bg-rose-50 disabled:opacity-60"
            >
              Delete Draft
            </button>
          )}
        </div>
      </div>

      {/* Single-Stage Approver Decision Panel */}
      {canDecide && (
        <div className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#BFDBFE] bg-[#EFF6FF] p-5 shadow-xs">
          <div>
            <h2 className="text-sm font-bold text-[#1E3A8A]">
              Approver Decision Required
            </h2>
            <p className="mt-0.5 text-xs text-slate-700">
              Review the line items, totals, validation checks, and source PDF
              below, then approve or reject this Purchase Order.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleApprove()}
              className="h-10 rounded-lg bg-emerald-600 px-5 text-xs font-semibold text-white shadow-xs hover:bg-emerald-700 disabled:opacity-60"
            >
              Approve PO
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => setShowRejectModal(true)}
              className="h-10 rounded-lg bg-[#DC2626] px-5 text-xs font-semibold text-white shadow-xs hover:bg-rose-700 disabled:opacity-60"
            >
              Reject PO
            </button>
          </div>
        </div>
      )}

      {/* Separation of Duties Notice */}
      {selfApprovalBlocked && (
        <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs font-medium text-amber-900">
          Separation of duties: You created this Purchase Order, so another
          authorized Approver must approve or reject it.
        </div>
      )}

      {/* Approved Final Banner */}
      {po.status === "APPROVED" && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-xs text-emerald-900">
          <strong>Approved (Final &amp; Locked):</strong> Approved by{" "}
          <strong>{po.decidedBy?.name ?? "Approver"}</strong>
          {po.decidedAt
            ? ` on ${new Date(po.decidedAt).toLocaleString("en-IN", {
                timeZone: "Asia/Kolkata",
              })} IST`
            : ""}
          . No further edits or status changes are permitted.
        </div>
      )}

      {/* Rejection Reason Banner */}
      {po.status === "REJECTED" && po.rejectionReason && (
        <div className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3.5 text-sm text-rose-900">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="font-semibold">
              Rejected by {po.decidedBy?.name ?? "Approver"}
            </p>
            {canEdit && (
              <span className="text-xs font-medium text-rose-700">
                Edit the fields below, click Save Changes, then click Resubmit
                for Approval.
              </span>
            )}
          </div>
          <p className="mt-1">{po.rejectionReason}</p>
        </div>
      )}

      {actionError && (
        <div
          role="alert"
          className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-800"
        >
          {actionError}
        </div>
      )}

      {actionSuccess && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
          {actionSuccess}
        </div>
      )}

      {/* PO Header & Line Items Form */}
      <form onSubmit={handleSave} className="space-y-6">
        <div className="grid grid-cols-1 gap-4 rounded-xl border border-[#DBEAFE] bg-white p-6 shadow-xs sm:grid-cols-2">
          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
              PO Number
            </label>
            <input
              type="text"
              disabled={!canEdit}
              value={poNumber}
              onChange={(e) => setPoNumber(e.target.value)}
              className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm text-slate-900 disabled:bg-slate-50 disabled:text-slate-600"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
              PO Date
            </label>
            <input
              type="date"
              disabled={!canEdit}
              value={poDate}
              onChange={(e) => setPoDate(e.target.value)}
              className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm text-slate-900 disabled:bg-slate-50 disabled:text-slate-600"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
              Vendor Name
            </label>
            <input
              type="text"
              disabled={!canEdit}
              value={vendorName}
              onChange={(e) => setVendorName(e.target.value)}
              className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 px-3 text-sm text-slate-900 disabled:bg-slate-50 disabled:text-slate-600"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
              Vendor GSTIN (Optional)
            </label>
            <input
              type="text"
              disabled={!canEdit}
              value={vendorGstin}
              onChange={(e) => setVendorGstin(e.target.value)}
              placeholder="27AAKCP1234F1Z5"
              className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm text-slate-900 disabled:bg-slate-50 disabled:text-slate-600"
            />
          </div>

          <div className="grid grid-cols-3 gap-2">
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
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
                className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 px-2.5 font-mono text-sm text-slate-900 disabled:bg-slate-50 disabled:text-slate-600"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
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
                className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 px-2.5 font-mono text-sm text-slate-900 disabled:bg-slate-50 disabled:text-slate-600"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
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
                className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 px-2.5 font-mono text-sm text-slate-900 disabled:bg-slate-50 disabled:text-slate-600"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label className="block text-xs font-semibold uppercase tracking-wide text-slate-600">
                Document Total (₹)
              </label>
              {canEdit && grandTotalPaise > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    setDocumentTotal((grandTotalPaise / 100).toFixed(2))
                  }
                  className="text-xs font-semibold text-[#1E40AF] hover:underline"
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
              className="mt-1.5 h-10 w-full rounded-lg border border-slate-300 px-3 font-mono text-sm text-slate-900 disabled:bg-slate-50 disabled:text-slate-600"
            />
          </div>
        </div>

        <LineItemEditor
          items={lineItems}
          onChange={setLineItems}
          disabled={!canEdit}
        />

        {canEdit && (
          <div className="flex justify-end gap-2">
            <button
              type="submit"
              disabled={busy}
              className="h-10 rounded-lg border border-[#1E40AF] bg-white px-5 text-sm font-semibold text-[#1E40AF] hover:bg-[#EFF6FF] disabled:opacity-60"
            >
              {busy ? "Saving..." : "Save Changes"}
            </button>
          </div>
        )}
      </form>

      {/* Mathematical Validation & PDF Reconciliation Panel */}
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
          if (sd.subtotal.value !== null)
            setSubtotal(sd.subtotal.value.toFixed(2));
          if (sd.taxAmount.value !== null)
            setTaxAmount(sd.taxAmount.value.toFixed(2));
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

      {/* Append-Only Action & Audit History */}
      <div className="rounded-xl border border-[#DBEAFE] bg-white p-6 shadow-xs">
        <h2 className="text-sm font-semibold text-[#1E3A8A]">
          Action &amp; Audit History (Append-Only)
        </h2>
        {po.auditLogs.length === 0 ? (
          <p className="mt-2 text-xs text-slate-500">No audit events yet.</p>
        ) : (
          <ol className="mt-4 space-y-3 border-l-2 border-[#DBEAFE] pl-4">
            {po.auditLogs.map((entry) => {
              const reason =
                entry.metadata && typeof entry.metadata.reason === "string"
                  ? entry.metadata.reason
                  : null;
              return (
                <li key={entry.id} className="text-xs">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full border border-[#BFDBFE] bg-[#EFF6FF] px-2 py-0.5 font-mono text-[10px] font-semibold text-[#1E40AF]">
                      {entry.action}
                    </span>
                    <span className="font-medium text-slate-800">
                      {entry.actor
                        ? `${entry.actor.name} (${entry.actor.role})`
                        : "System"}
                    </span>
                    <span className="font-mono text-slate-500">
                      {new Date(entry.createdAt).toLocaleString("en-IN", {
                        timeZone: "Asia/Kolkata",
                      })}{" "}
                      IST
                    </span>
                  </div>
                  {reason && (
                    <p className="mt-1 font-medium text-rose-700">
                      Remark: {reason}
                    </p>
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
          <div className="w-full max-w-md rounded-xl border border-[#DBEAFE] bg-white p-6 shadow-xl">
            <h3 className="text-base font-bold text-[#1E3A8A]">
              Reject Purchase Order {po.poNumber}
            </h3>
            <p className="mt-1 text-xs text-slate-600">
              A rejection reason is mandatory and will be recorded in the
              append-only action history.
            </p>
            <form onSubmit={handleReject} className="mt-4 space-y-4">
              <textarea
                required
                minLength={3}
                rows={4}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="Explain what needs to be corrected..."
                className="w-full rounded-lg border border-slate-300 p-3 text-sm text-slate-900 focus:border-[#DC2626] focus:outline-none"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowRejectModal(false)}
                  className="h-9 rounded-lg border border-slate-300 px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={busy || rejectReason.trim().length < 3}
                  className="h-9 rounded-lg bg-[#DC2626] px-4 text-xs font-semibold text-white hover:bg-rose-700 disabled:opacity-50"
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
