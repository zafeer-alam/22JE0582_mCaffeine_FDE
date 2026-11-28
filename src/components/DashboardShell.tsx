"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { NotificationBell } from "@/components/NotificationBell";

export type UserRole =
  | "ADMIN"
  | "CREATOR"
  | "APPROVER"
  | "CREATOR_APPROVER"
  | "PROCUREMENT"
  | "FINANCE";

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  permissions: string[];
}

const ROLE_STYLES: Record<UserRole, string> = {
  ADMIN: "bg-[#1E3A8A] text-white border-[#1E3A8A]",
  CREATOR: "bg-[#EFF6FF] text-[#1E40AF] border-[#BFDBFE]",
  PROCUREMENT: "bg-[#EFF6FF] text-[#1E40AF] border-[#BFDBFE]",
  APPROVER: "bg-emerald-50 text-emerald-900 border-emerald-200",
  CREATOR_APPROVER: "bg-amber-50 text-amber-900 border-amber-200",
  FINANCE: "bg-slate-100 text-slate-700 border-slate-200",
};

const ROLE_LABELS: Record<UserRole, string> = {
  ADMIN: "Admin",
  CREATOR: "Creator",
  PROCUREMENT: "Creator",
  APPROVER: "Approver",
  CREATOR_APPROVER: "Creator + Approver",
  FINANCE: "Finance",
};

export function DashboardShell({
  children,
}: {
  children: (user: SessionUser) => ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [user, setUser] = useState<SessionUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [loggingOut, setLoggingOut] = useState(false);

  useEffect(() => {
    let active = true;
    async function loadUser() {
      try {
        const res = await fetch("/api/auth/me", { cache: "no-store" });
        if (!res.ok) {
          if (active) router.replace("/login");
          return;
        }
        const data = (await res.json()) as { user: SessionUser };
        if (active) setUser(data.user);
      } catch {
        if (active) router.replace("/login");
      } finally {
        if (active) setLoading(false);
      }
    }
    void loadUser();
    return () => {
      active = false;
    };
  }, [router]);

  async function handleLogout() {
    setLoggingOut(true);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
      router.replace("/login");
    } finally {
      setLoggingOut(false);
    }
  }

  if (loading) {
    return (
      <div className="min-h-screen bg-[var(--color-background)]">
        <div className="h-16 border-b border-[#DBEAFE] bg-white" />
        <div className="mx-auto max-w-7xl space-y-6 px-4 py-8 sm:px-6">
          <div className="h-8 w-64 animate-pulse rounded-lg bg-slate-200/80" />
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
            {Array.from({ length: 6 }).map((_, idx) => (
              <div
                key={idx}
                className="h-24 animate-pulse rounded-xl border border-[#DBEAFE] bg-white"
              />
            ))}
          </div>
          <div className="h-64 animate-pulse rounded-xl border border-[#DBEAFE] bg-white" />
        </div>
      </div>
    );
  }

  if (!user) {
    return null;
  }

  const canCreate = user.permissions.includes("po:create");
  const canReadAudit = user.permissions.includes("audit:read");

  const navItems = [
    { href: "/dashboard", label: "Overview", exact: true },
    { href: "/dashboard/pos", label: "Purchase Orders", exact: false },
    ...(canCreate
      ? [{ href: "/dashboard/pos/new", label: "New PO", exact: true }]
      : []),
    ...(canReadAudit
      ? [{ href: "/dashboard/audit", label: "Audit Logs", exact: true }]
      : []),
  ];

  return (
    <div className="min-h-screen bg-[var(--color-background)]">
      <header className="sticky top-0 z-20 border-b border-[#DBEAFE] bg-white/95 backdrop-blur-sm">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-4 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-6">
            <Link
              href="/dashboard"
              className="flex items-center gap-2.5 text-sm font-bold tracking-tight text-[#1E3A8A]"
            >
              <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-[#1E40AF] text-white shadow-xs">
                <svg
                  className="h-4 w-4"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2.2"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                  aria-hidden="true"
                >
                  <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
                  <polyline points="14 2 14 8 20 8" />
                  <path d="m9 15 2 2 4-4" />
                </svg>
              </span>
              <span className="flex flex-col leading-tight">
                <span className="text-sm font-bold text-[#1E3A8A]">
                  mCaffeine PO
                </span>
                <span className="text-[10px] font-medium uppercase tracking-wider text-slate-500">
                  PEP Brands
                </span>
              </span>
            </Link>

            <nav
              aria-label="Primary navigation"
              className="hidden items-center gap-1 md:flex"
            >
              {navItems.map((item) => {
                const active = item.exact
                  ? pathname === item.href
                  : pathname.startsWith(item.href) &&
                    pathname !== "/dashboard/pos/new";
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    aria-current={active ? "page" : undefined}
                    className={`rounded-lg px-3 py-2 text-sm font-medium ${
                      active
                        ? "bg-[#1E40AF] text-white shadow-xs"
                        : "text-slate-600 hover:bg-[#EFF6FF] hover:text-[#1E40AF]"
                    }`}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-2.5 sm:gap-3">
            <NotificationBell />
            <div className="hidden text-right lg:block">
              <p className="text-xs font-semibold text-slate-900">{user.name}</p>
              <p className="font-mono text-[11px] text-slate-500">
                {user.email}
              </p>
            </div>
            <span
              className={`whitespace-nowrap rounded-full border px-2.5 py-0.5 text-[11px] font-semibold tracking-wide ${ROLE_STYLES[user.role]}`}
            >
              {ROLE_LABELS[user.role]}
            </span>
            <button
              type="button"
              onClick={() => void handleLogout()}
              disabled={loggingOut}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 shadow-xs hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-60"
            >
              <svg
                className="h-3.5 w-3.5 text-slate-500"
                viewBox="0 0 24 24"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
              >
                <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
                <polyline points="16 17 21 12 16 7" />
                <line x1="21" y1="12" x2="9" y2="12" />
              </svg>
              <span>{loggingOut ? "..." : "Sign out"}</span>
            </button>
          </div>
        </div>

        {/* Mobile navigation bar */}
        <nav
          aria-label="Mobile navigation"
          className="flex items-center gap-1 overflow-x-auto border-t border-slate-100 px-4 py-2 md:hidden"
        >
          {navItems.map((item) => {
            const active = item.exact
              ? pathname === item.href
              : pathname.startsWith(item.href) &&
                pathname !== "/dashboard/pos/new";
            return (
              <Link
                key={item.href}
                href={item.href}
                aria-current={active ? "page" : undefined}
                className={`whitespace-nowrap rounded-lg px-3 py-1.5 text-xs font-semibold ${
                  active
                    ? "bg-[#1E40AF] text-white"
                    : "text-slate-600 hover:bg-[#EFF6FF] hover:text-[#1E40AF]"
                }`}
              >
                {item.label}
              </Link>
            );
          })}
        </nav>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6 sm:px-6 sm:py-8">
        {children(user)}
      </main>
    </div>
  );
}
