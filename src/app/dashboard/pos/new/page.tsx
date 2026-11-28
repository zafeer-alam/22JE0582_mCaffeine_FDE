"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { FormEvent, useState } from "react";
import { DashboardShell, type SessionUser } from "@/components/DashboardShell";
import {
  computeGrandTotalPaise,
  LineItemEditor,
  type EditableLineItem,
} from "@/components/LineItemEditor";
import { formatINR } from "@/lib/po-validation";

function CreatePOContent({ user }: { user: SessionUser }) {
  const router = useRouter();
  const canCreate = user.permissions.includes("po:create");

  const today = new Date().toISOString().slice(0, 10);
  const [poNumber, setPoNumber] = useState("");
  const [poDate, setPoDate] = useState(today);
  const [vendorName, setVendorName] = useState("");
  const [documentTotal, setDocumentTotal] = useState("");
  const [lineItems, setLineItems] = useState<EditableLineItem[]>([
    { sku: "", description: "", quantity: "1", unitPrice: "" },
  ]);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!canCreate) {
    return (
      <div className="rounded-xl border border-amber-200 bg-amber-50 p-6">
        <h1 className="text-lg font-bold text-amber-900">Access Restricted</h1>
        <p className="mt-1 text-sm text-amber-800">
          Your role ({user.role}) does not have permission to create Purchase
          Orders.
        </p>
        <Link
          href="/dashboard/pos"
          className="mt-4 inline-flex rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white"
        >
          &larr; Back to Purchase Orders
        </Link>
      </div>
    );
  }

  const grandTotalPaise = computeGrandTotalPaise(lineItems);
  const docTotalPaise = Math.round((Number(documentTotal) || 0) * 100);
  const hasMismatch =
    documentTotal.trim().length > 0 &&
    grandTotalPaise > 0 &&
    Math.abs(docTotalPaise - grandTotalPaise) > 100;

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError(null);

    const parsedItems = lineItems.map((row) => ({
      sku: row.sku.trim() || undefined,
      description: row.description.trim(),
      quantity: Number(row.quantity),
      unitPrice: Number(row.unitPrice),
    }));

    const finalDocTotal =
      documentTotal.trim() !== ""
        ? Number(documentTotal)
        : grandTotalPaise / 100;

    if (!poNumber.trim() || !vendorName.trim() || !poDate) {
      setError("PO number, PO date, and vendor name are required.");
      return;
    }

    if (!Number.isFinite(finalDocTotal) || finalDocTotal <= 0) {
      setError("Please enter valid positive line item prices or document total.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/pos", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          poNumber: poNumber.trim(),
          poDate,
          vendorName: vendorName.trim(),
          documentTotal: finalDocTotal,
          lineItems: parsedItems,
        }),
      });

      const data = (await res.json()) as {
        purchaseOrder?: { id: string };
        error?: string;
      };

      if (!res.ok || !data.purchaseOrder) {
        setError(data.error || "Unable to create purchase order.");
        return;
      }

      router.push(`/dashboard/pos/${data.purchaseOrder.id}`);
    } catch {
      setError("Network error while creating purchase order.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <Link
            href="/dashboard/pos"
            className="text-xs font-medium text-slate-500 hover:text-slate-800"
          >
            &larr; Back to Purchase Orders
          </Link>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
            Create Purchase Order
          </h1>
          <p className="text-sm text-slate-600">
            Saved as a <span className="font-semibold">DRAFT</span> first. You
            can review and submit for approval on the next screen.
          </p>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="space-y-6">
        <div className="grid grid-cols-1 gap-4 rounded-xl border border-slate-200 bg-white p-6 shadow-sm sm:grid-cols-2">
          <div>
            <label
              htmlFor="poNumber"
              className="block text-xs font-semibold uppercase tracking-wide text-slate-600"
            >
              PO Number
            </label>
            <input
              id="poNumber"
              type="text"
              required
              value={poNumber}
              onChange={(e) => setPoNumber(e.target.value)}
              placeholder="PO-2026-001"
              className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="poDate"
              className="block text-xs font-semibold uppercase tracking-wide text-slate-600"
            >
              PO Date
            </label>
            <input
              id="poDate"
              type="date"
              required
              value={poDate}
              onChange={(e) => setPoDate(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
            />
          </div>

          <div>
            <label
              htmlFor="vendorName"
              className="block text-xs font-semibold uppercase tracking-wide text-slate-600"
            >
              Vendor Name
            </label>
            <input
              id="vendorName"
              type="text"
              required
              value={vendorName}
              onChange={(e) => setVendorName(e.target.value)}
              placeholder="ABC Industries"
              className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 focus:border-slate-900 focus:outline-none"
            />
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label
                htmlFor="documentTotal"
                className="block text-xs font-semibold uppercase tracking-wide text-slate-600"
              >
                Document Total (₹)
              </label>
              {grandTotalPaise > 0 && (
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
              id="documentTotal"
              type="number"
              min="0.01"
              step="0.01"
              value={documentTotal}
              onChange={(e) => setDocumentTotal(e.target.value)}
              placeholder={
                grandTotalPaise > 0
                  ? (grandTotalPaise / 100).toFixed(2)
                  : "Leave blank to use calculated total"
              }
              className={`mt-1.5 w-full rounded-lg border px-3 py-2 text-sm text-slate-900 focus:outline-none ${
                hasMismatch
                  ? "border-rose-400 bg-rose-50"
                  : "border-slate-300 focus:border-slate-900"
              }`}
            />
            {hasMismatch && (
              <p className="mt-1 text-xs font-medium text-rose-700">
                Warning: Document total differs from calculated line total (
                {formatINR(grandTotalPaise / 100)}). Submission will be blocked
                until totals match within ₹1.00.
              </p>
            )}
          </div>
        </div>

        <LineItemEditor items={lineItems} onChange={setLineItems} />

        {error && (
          <div
            role="alert"
            className="rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm font-medium text-rose-700"
          >
            {error}
          </div>
        )}

        <div className="flex items-center justify-end gap-3">
          <Link
            href="/dashboard/pos"
            className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            Cancel
          </Link>
          <button
            type="submit"
            disabled={submitting}
            className="rounded-lg bg-slate-900 px-5 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
          >
            {submitting ? "Saving Draft..." : "Save as Draft"}
          </button>
        </div>
      </form>
    </div>
  );
}

export default function NewPOPage() {
  return (
    <DashboardShell>{(user) => <CreatePOContent user={user} />}</DashboardShell>
  );
}
