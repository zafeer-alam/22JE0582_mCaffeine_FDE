"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { NotificationBell } from "@/components/NotificationBell";

export interface SessionUser {
  id: string;
  email: string;
  name: string;
  role: "ADMIN" | "PROCUREMENT" | "FINANCE" | "APPROVER";
  permissions: string[];
}

const ROLE_STYLES: Record<SessionUser["role"], string> = {
  ADMIN: "bg-slate-900 text-white",
  PROCUREMENT: "bg-blue-100 text-blue-800",
  FINANCE: "bg-amber-100 text-amber-800",
  APPROVER: "bg-emerald-100 text-emerald-800",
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
      <div className="flex min-h-screen items-center justify-center bg-slate-50">
        <p className="text-sm text-slate-500">Loading workspace...</p>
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
    <div className="min-h-screen bg-slate-50">
      <header className="sticky top-0 z-10 border-b border-slate-200 bg-white">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-4 px-6 py-3">
          <div className="flex items-center gap-6">
            <Link
              href="/dashboard"
              className="flex items-center gap-2 text-sm font-bold tracking-tight text-slate-900"
            >
              <span className="rounded-md bg-slate-900 px-2 py-0.5 text-xs text-white">
                PEP
              </span>
              <span>PO Workflow</span>
            </Link>
            <nav className="flex items-center gap-1">
              {navItems.map((item) => {
                const active = item.exact
                  ? pathname === item.href
                  : pathname.startsWith(item.href) &&
                    pathname !== "/dashboard/pos/new";
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                      active
                        ? "bg-slate-900 text-white"
                        : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                    }`}
                  >
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          </div>

          <div className="flex items-center gap-3">
            <NotificationBell />
            <div className="hidden text-right sm:block">
              <p className="text-xs font-semibold text-slate-900">{user.name}</p>
              <p className="text-[11px] text-slate-500">{user.email}</p>
            </div>
            <span
              className={`rounded-full px-2.5 py-0.5 text-xs font-semibold ${ROLE_STYLES[user.role]}`}
            >
              {user.role}
            </span>
            <button
              type="button"
              onClick={() => void handleLogout()}
              disabled={loggingOut}
              className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-60"
            >
              {loggingOut ? "..." : "Sign out"}
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl px-6 py-8">{children(user)}</main>
    </div>
  );
}
