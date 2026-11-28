"use client";

import { formatINR } from "@/lib/po-validation";

export interface EditableLineItem {
  sku: string;
  description: string;
  quantity: string;
  unitPrice: string;
}

export function computeRowTotalPaise(row: EditableLineItem): number {
  const qty = Number(row.quantity);
  const price = Number(row.unitPrice);
  if (!Number.isFinite(qty) || !Number.isFinite(price) || qty <= 0 || price <= 0) {
    return 0;
  }
  return Math.round(qty) * Math.round(price * 100);
}

export function computeGrandTotalPaise(rows: EditableLineItem[]): number {
  return rows.reduce((sum, r) => sum + computeRowTotalPaise(r), 0);
}

export function LineItemEditor({
  items,
  onChange,
  disabled = false,
}: {
  items: EditableLineItem[];
  onChange: (next: EditableLineItem[]) => void;
  disabled?: boolean;
}) {
  function updateRow(idx: number, field: keyof EditableLineItem, value: string) {
    const next = items.map((row, i) =>
      i === idx ? { ...row, [field]: value } : row
    );
    onChange(next);
  }

  function addRow() {
    onChange([...items, { sku: "", description: "", quantity: "1", unitPrice: "" }]);
  }

  function removeRow(idx: number) {
    if (items.length <= 1) return;
    onChange(items.filter((_, i) => i !== idx));
  }

  const grandTotalPaise = computeGrandTotalPaise(items);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h3 className="text-sm font-semibold text-slate-900">Line Items</h3>
        {!disabled && (
          <button
            type="button"
            onClick={addRow}
            className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50"
          >
            + Add Line Item
          </button>
        )}
      </div>

      <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
        <table className="min-w-full divide-y divide-slate-200 text-sm">
          <thead className="bg-slate-50 text-left text-xs font-semibold uppercase tracking-wide text-slate-500">
            <tr>
              <th className="px-3 py-2.5 w-28">SKU</th>
              <th className="px-3 py-2.5">Description</th>
              <th className="px-3 py-2.5 w-24 text-right">Qty</th>
              <th className="px-3 py-2.5 w-32 text-right">Unit Price (₹)</th>
              <th className="px-3 py-2.5 w-36 text-right">Line Total</th>
              {!disabled && <th className="px-3 py-2.5 w-16" />}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {items.map((row, idx) => {
              const rowPaise = computeRowTotalPaise(row);
              return (
                <tr key={idx}>
                  <td className="px-3 py-2">
                    <input
                      type="text"
                      disabled={disabled}
                      value={row.sku}
                      onChange={(e) => updateRow(idx, "sku", e.target.value)}
                      placeholder="MC-001"
                      className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-xs text-slate-900 disabled:bg-slate-50 disabled:text-slate-600"
                    />
                  </td>
                  <td className="px-3 py-2">
                    <input
                      type="text"
                      required
                      disabled={disabled}
                      value={row.description}
                      onChange={(e) =>
                        updateRow(idx, "description", e.target.value)
                      }
                      placeholder="Item description"
                      className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-xs text-slate-900 disabled:bg-slate-50 disabled:text-slate-600"
                    />
                  </td>
                  <td className="px-3 py-2">
                    <input
                      type="number"
                      min={1}
                      step={1}
                      required
                      disabled={disabled}
                      value={row.quantity}
                      onChange={(e) => updateRow(idx, "quantity", e.target.value)}
                      className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-right text-xs text-slate-900 disabled:bg-slate-50 disabled:text-slate-600"
                    />
                  </td>
                  <td className="px-3 py-2">
                    <input
                      type="number"
                      min="0.01"
                      step="0.01"
                      required
                      disabled={disabled}
                      value={row.unitPrice}
                      onChange={(e) =>
                        updateRow(idx, "unitPrice", e.target.value)
                      }
                      placeholder="0.00"
                      className="w-full rounded-md border border-slate-300 px-2 py-1.5 text-right text-xs text-slate-900 disabled:bg-slate-50 disabled:text-slate-600"
                    />
                  </td>
                  <td className="px-3 py-2 text-right font-mono text-xs font-semibold text-slate-800">
                    {formatINR(rowPaise / 100)}
                  </td>
                  {!disabled && (
                    <td className="px-3 py-2 text-right">
                      <button
                        type="button"
                        disabled={items.length <= 1}
                        onClick={() => removeRow(idx)}
                        className="rounded px-2 py-1 text-xs font-medium text-rose-600 hover:bg-rose-50 disabled:opacity-30"
                        title="Remove line item"
                      >
                        Remove
                      </button>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
          <tfoot className="bg-slate-50">
            <tr>
              <td
                colSpan={4}
                className="px-3 py-2.5 text-right text-xs font-semibold uppercase tracking-wide text-slate-600"
              >
                Calculated Line Total
              </td>
              <td className="px-3 py-2.5 text-right font-mono text-sm font-bold text-slate-900">
                {formatINR(grandTotalPaise / 100)}
              </td>
              {!disabled && <td />}
            </tr>
          </tfoot>
        </table>
      </div>
    </div>
  );
}
