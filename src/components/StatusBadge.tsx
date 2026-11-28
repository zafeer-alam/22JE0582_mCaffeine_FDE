"use client";

export type POStatus = "DRAFT" | "SUBMITTED" | "APPROVED" | "REJECTED";

const STYLES: Record<
  POStatus,
  { badge: string; dot: string; label: string }
> = {
  DRAFT: {
    badge: "bg-slate-100 text-slate-700 border-slate-200",
    dot: "bg-slate-500",
    label: "DRAFT",
  },
  SUBMITTED: {
    badge: "bg-amber-50 text-amber-900 border-amber-200",
    dot: "bg-amber-500",
    label: "SUBMITTED",
  },
  APPROVED: {
    badge: "bg-emerald-50 text-emerald-900 border-emerald-200",
    dot: "bg-emerald-600",
    label: "APPROVED",
  },
  REJECTED: {
    badge: "bg-rose-50 text-rose-900 border-rose-200",
    dot: "bg-rose-600",
    label: "REJECTED",
  },
};

export function StatusBadge({ status }: { status: POStatus }) {
  const style = STYLES[status];
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tracking-wide ${style.badge}`}
    >
      <span
        className={`h-1.5 w-1.5 rounded-full ${style.dot}`}
        aria-hidden="true"
      />
      {style.label}
    </span>
  );
}
