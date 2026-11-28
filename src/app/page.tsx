import { HealthBadge } from "@/components/HealthBadge";

export default function HomePage() {
  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center px-6 py-16">
      <div className="space-y-6">
        <div className="space-y-2">
          <span className="inline-flex items-center rounded-full bg-slate-900 px-3 py-1 text-xs font-semibold text-white">
            PEP Brands • Enterprise Engineering
          </span>
          <h1 className="text-3xl font-bold tracking-tight text-slate-900 sm:text-4xl">
            Purchase Order Workflow
          </h1>
          <p className="text-base text-slate-600">
            Internal PO intake, automated PDF extraction, mathematical
            validation, and server-enforced approval workflow for mCaffeine and
            HYPHEN.
          </p>
        </div>

        <HealthBadge />

        <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
          <h2 className="text-sm font-semibold text-slate-900">
            Phase 0 Foundation Ready
          </h2>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-slate-600">
            <li>Next.js App Router + TypeScript + Tailwind CSS configured</li>
            <li>Prisma PostgreSQL client ready for hosted DB (Neon/Supabase)</li>
            <li>
              Live <code className="rounded bg-slate-100 px-1 py-0.5">/api/health</code>{" "}
              endpoint with structured JSON logging
            </li>
            <li>
              Next: Phase 1 (Database schema, seeded users, authentication &amp;
              RBAC guards)
            </li>
          </ul>
        </div>
      </div>
    </main>
  );
}
