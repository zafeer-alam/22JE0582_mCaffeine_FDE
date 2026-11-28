import Link from "next/link";
import { HealthBadge } from "@/components/HealthBadge";

const CAPABILITIES = [
  {
    title: "Automated PDF & OCR Intake",
    description:
      "Dual-layer extraction (native PDF + Tesseract OCR fallback) with private Supabase Storage and signed URLs.",
    icon: (
      <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8zM14 2v6h6M9 15h6M9 11h2" />
    ),
  },
  {
    title: "Mathematical & GST Reconciliation",
    description:
      "Integer-paise line-item validation, CGST/SGST/IGST verification, and strict submission blocking on discrepancies.",
    icon: <path d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />,
  },
  {
    title: "Server-Enforced Approval Workflow",
    description:
      "Single-stage DRAFT → SUBMITTED → APPROVED / REJECTED flow with strict separation of duties — nobody can approve their own PO.",
    icon: (
      <path d="M17 21v-2a4 4 0 0 0-4-4H5a4 4 0 0 0-4 4v2M9 7a4 4 0 1 0 0-8 4 4 0 0 0 0 8zM23 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
    ),
  },
  {
    title: "Live Analytics & Audit Trail",
    description:
      "Role-scoped spend reporting, overdue approval alerts, CSV/JSON exports, and immutable activity logging.",
    icon: <path d="M18 20V10M12 20V4M6 20v-6" />,
  },
];

export default function HomePage() {
  return (
    <main className="min-h-screen bg-[var(--color-background)]">
      <div className="mx-auto flex min-h-screen max-w-5xl flex-col justify-center px-6 py-16">
        <div className="space-y-8">
          <div className="space-y-4">
            <div className="inline-flex items-center gap-2 rounded-full border border-[#BFDBFE] bg-[#EFF6FF] px-3.5 py-1 text-xs font-semibold text-[#1E40AF]">
              <span
                className="h-2 w-2 rounded-full bg-[#D97706]"
                aria-hidden="true"
              />
              PEP Brands • Enterprise Procurement Engineering
            </div>

            <h1 className="text-3xl font-bold tracking-tight text-[#1E3A8A] sm:text-5xl">
              mCaffeine Purchase Order Workflow
            </h1>

            <p className="max-w-2xl text-base leading-relaxed text-slate-600">
              End-to-end internal PO intake, automated PDF reconciliation,
              server-enforced multi-level approvals, and GST finance controls
              for mCaffeine and HYPHEN.
            </p>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <Link
                href="/login"
                className="inline-flex h-11 items-center gap-2 rounded-lg bg-[#1E40AF] px-5 text-sm font-semibold text-white shadow-sm hover:bg-[#1E3A8A]"
              >
                <span>Sign in to Workspace</span>
                <svg
                  className="h-4 w-4"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <line x1="5" y1="12" x2="19" y2="12" />
                  <polyline points="12 5 19 12 12 19" />
                </svg>
              </Link>
              <Link
                href="/dashboard"
                className="inline-flex h-11 items-center rounded-lg border border-[#DBEAFE] bg-white px-5 text-sm font-semibold text-[#1E3A8A] shadow-xs hover:bg-[#EFF6FF]"
              >
                Open Dashboard
              </Link>
            </div>
          </div>

          <HealthBadge />

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            {CAPABILITIES.map((cap) => (
              <div
                key={cap.title}
                className="rounded-xl border border-[#DBEAFE] bg-white p-5 shadow-xs hover:border-[#93C5FD]"
              >
                <div className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-[#EFF6FF] text-[#1E40AF]">
                  <svg
                    className="h-5 w-5"
                    viewBox="0 0 24 24"
                    fill="none"
                    stroke="currentColor"
                    strokeWidth="2"
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    aria-hidden="true"
                  >
                    {cap.icon}
                  </svg>
                </div>
                <h2 className="mt-3 text-sm font-semibold text-[#1E3A8A]">
                  {cap.title}
                </h2>
                <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                  {cap.description}
                </p>
              </div>
            ))}
          </div>
        </div>
      </div>
    </main>
  );
}
