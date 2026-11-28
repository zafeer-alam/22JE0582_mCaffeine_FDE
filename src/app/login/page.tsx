"use client";

import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";

type UserRole =
  | "ADMIN"
  | "CREATOR"
  | "APPROVER"
  | "CREATOR_APPROVER"
  | "PROCUREMENT"
  | "FINANCE";

interface UserProfile {
  id: string;
  email: string;
  name: string;
  role: UserRole;
  permissions: string[];
}

const ROLE_BADGE_STYLES: Record<UserRole, string> = {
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

export default function LoginPage() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    async function loadSession() {
      try {
        const res = await fetch("/api/auth/me", { cache: "no-store" });
        if (res.ok && active) {
          const data = (await res.json()) as { user: UserProfile };
          setUser(data.user);
        }
      } catch {
        // Treat network errors as unauthenticated
      } finally {
        if (active) setCheckingSession(false);
      }
    }
    void loadSession();
    return () => {
      active = false;
    };
  }, []);

  async function handleSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setError("Please enter both your email address and password.");
      return;
    }

    setSubmitting(true);
    try {
      const res = await fetch("/api/auth/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: trimmedEmail, password }),
      });

      const data = (await res.json()) as {
        user?: UserProfile;
        error?: string;
      };

      if (!res.ok || !data.user) {
        setError(data.error || "Sign-in failed. Please check your credentials.");
        return;
      }

      setUser(data.user);
      setPassword("");
    } catch {
      setError("Unable to reach the server. Please try again.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleLogout() {
    setLoggingOut(true);
    setError(null);
    try {
      await fetch("/api/auth/logout", { method: "POST" });
      setUser(null);
      setEmail("");
      setPassword("");
    } catch {
      setError("Unable to sign out right now. Please try again.");
    } finally {
      setLoggingOut(false);
    }
  }

  return (
    <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6 py-16">
      <div className="space-y-6">
        <div className="space-y-3">
          <Link
            href="/"
            className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600 hover:text-[#1E40AF]"
          >
            <svg
              className="h-3.5 w-3.5"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <line x1="19" y1="12" x2="5" y2="12" />
              <polyline points="12 19 5 12 12 5" />
            </svg>
            Back to Home
          </Link>

          <div className="flex items-center gap-2.5">
            <span className="inline-flex h-9 w-9 items-center justify-center rounded-lg bg-[#1E40AF] text-white shadow-xs">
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
                <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
                <path d="M7 11V7a5 5 0 0 1 10 0v4" />
              </svg>
            </span>
            <span className="rounded-full border border-[#BFDBFE] bg-[#EFF6FF] px-3 py-1 text-xs font-semibold text-[#1E40AF]">
              PEP Brands • Enterprise Auth
            </span>
          </div>

          <h1 className="text-2xl font-bold tracking-tight text-[#1E3A8A]">
            {user ? "Authenticated Session" : "Sign in to PO Workflow"}
          </h1>
          <p className="text-sm leading-relaxed text-slate-600">
            {user
              ? "Your role and permissions are verified server-side on every request."
              : "Use your assigned mCaffeine / HYPHEN internal account."}
          </p>
        </div>

        <div className="rounded-xl border border-[#DBEAFE] bg-white p-6 shadow-sm">
          {checkingSession ? (
            <div className="space-y-3 py-2">
              <div className="h-4 w-2/3 animate-pulse rounded bg-slate-100" />
              <div className="h-10 w-full animate-pulse rounded-lg bg-slate-100" />
              <div className="h-10 w-full animate-pulse rounded-lg bg-slate-100" />
            </div>
          ) : user ? (
            <div className="space-y-5">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-base font-semibold text-slate-900">
                    {user.name}
                  </p>
                  <p className="font-mono text-xs text-slate-600">
                    {user.email}
                  </p>
                </div>
                <span
                  className={`inline-flex whitespace-nowrap rounded-full border px-2.5 py-0.5 text-xs font-semibold ${ROLE_BADGE_STYLES[user.role]}`}
                >
                  {ROLE_LABELS[user.role]}
                </span>
              </div>

              <div className="border-t border-slate-100 pt-4">
                <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">
                  Assigned Permissions
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {user.permissions.map((perm) => (
                    <span
                      key={perm}
                      className="rounded-md border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[11px] text-slate-700"
                    >
                      {perm}
                    </span>
                  ))}
                </div>
              </div>

              {error && (
                <p
                  role="alert"
                  className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
                >
                  {error}
                </p>
              )}

              <div className="flex flex-col gap-2.5">
                <Link
                  href="/dashboard"
                  className="inline-flex h-11 w-full items-center justify-center rounded-lg bg-[#1E40AF] px-4 text-sm font-semibold text-white shadow-xs hover:bg-[#1E3A8A]"
                >
                  Open Dashboard &rarr;
                </Link>
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  disabled={loggingOut}
                  className="inline-flex h-10 w-full items-center justify-center rounded-lg border border-slate-300 bg-white px-4 text-sm font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-60"
                >
                  {loggingOut ? "Signing out..." : "Sign out"}
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleSubmit} className="space-y-4" noValidate>
              <div>
                <label
                  htmlFor="email"
                  className="block text-xs font-semibold uppercase tracking-wide text-slate-700"
                >
                  Work Email
                </label>
                <input
                  id="email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@mcaffeine.local"
                  className="mt-1.5 h-11 w-full rounded-lg border border-slate-300 bg-white px-3.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E40AF] focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="password"
                  className="block text-xs font-semibold uppercase tracking-wide text-slate-700"
                >
                  Password
                </label>
                <div className="relative mt-1.5">
                  <input
                    id="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    required
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your password"
                    className="h-11 w-full rounded-lg border border-slate-300 bg-white pl-3.5 pr-16 text-sm text-slate-900 placeholder:text-slate-400 focus:border-[#1E40AF] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? "Hide password" : "Show password"}
                    className="absolute right-2 top-1/2 -translate-y-1/2 rounded px-2 py-1 text-xs font-semibold text-slate-600 hover:bg-slate-100 hover:text-[#1E40AF]"
                  >
                    {showPassword ? "Hide" : "Show"}
                  </button>
                </div>
              </div>

              {error && (
                <p
                  role="alert"
                  className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700"
                >
                  {error}
                </p>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="inline-flex h-11 w-full items-center justify-center rounded-lg bg-[#1E40AF] px-4 text-sm font-semibold text-white shadow-xs hover:bg-[#1E3A8A] disabled:opacity-60"
              >
                {submitting ? "Signing in..." : "Sign in"}
              </button>
            </form>
          )}
        </div>
      </div>
    </main>
  );
}
