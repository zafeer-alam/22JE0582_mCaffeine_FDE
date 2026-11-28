"use client";

import Link from "next/link";
import { FormEvent, useEffect, useState } from "react";

interface UserProfile {
  id: string;
  email: string;
  name: string;
  role: "ADMIN" | "PROCUREMENT" | "FINANCE" | "APPROVER";
  permissions: string[];
}

const ROLE_BADGE_STYLES: Record<UserProfile["role"], string> = {
  ADMIN: "bg-slate-900 text-white",
  PROCUREMENT: "bg-blue-100 text-blue-800",
  FINANCE: "bg-amber-100 text-amber-800",
  APPROVER: "bg-emerald-100 text-emerald-800",
};

export default function LoginPage() {
  const [user, setUser] = useState<UserProfile | null>(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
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
        <div className="space-y-2">
          <Link
            href="/"
            className="inline-flex items-center text-xs font-medium text-slate-500 hover:text-slate-800"
          >
            &larr; Back to Home
          </Link>
          <div>
            <span className="inline-flex items-center rounded-full bg-slate-900 px-3 py-1 text-xs font-semibold text-white">
              PEP Brands • Enterprise Engineering
            </span>
          </div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            {user ? "Authenticated Session" : "Sign in to PO Workflow"}
          </h1>
          <p className="text-sm text-slate-600">
            {user
              ? "Your role and permissions are verified server-side on every request."
              : "Use your assigned mCaffeine / HYPHEN internal account."}
          </p>
        </div>

        <div className="rounded-xl border border-slate-200 bg-white p-6 shadow-sm">
          {checkingSession ? (
            <p className="text-sm text-slate-500">Checking active session...</p>
          ) : user ? (
            <div className="space-y-5">
              <div className="flex items-start justify-between gap-4">
                <div>
                  <p className="text-base font-semibold text-slate-900">
                    {user.name}
                  </p>
                  <p className="text-sm text-slate-600">{user.email}</p>
                </div>
                <span
                  className={`inline-flex rounded-full px-2.5 py-1 text-xs font-semibold ${ROLE_BADGE_STYLES[user.role]}`}
                >
                  {user.role}
                </span>
              </div>

              <div className="border-t border-slate-100 pt-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
                  Assigned Permissions
                </p>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {user.permissions.map((perm) => (
                    <span
                      key={perm}
                      className="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-xs text-slate-700"
                    >
                      {perm}
                    </span>
                  ))}
                </div>
              </div>

              {error && (
                <p
                  role="alert"
                  className="rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700"
                >
                  {error}
                </p>
              )}

              <div className="flex flex-col gap-2">
                <Link
                  href="/dashboard"
                  className="w-full rounded-lg bg-slate-900 px-4 py-2.5 text-center text-sm font-semibold text-white hover:bg-slate-800"
                >
                  Open Dashboard &rarr;
                </Link>
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  disabled={loggingOut}
                  className="w-full rounded-lg border border-slate-300 bg-slate-50 px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-60"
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
                  className="block text-xs font-semibold uppercase tracking-wide text-slate-600"
                >
                  Email
                </label>
                <input
                  id="email"
                  type="email"
                  autoComplete="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="name@mcaffeine.local"
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                />
              </div>

              <div>
                <label
                  htmlFor="password"
                  className="block text-xs font-semibold uppercase tracking-wide text-slate-600"
                >
                  Password
                </label>
                <input
                  id="password"
                  type="password"
                  autoComplete="current-password"
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Enter your password"
                  className="mt-1.5 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-slate-900 focus:outline-none"
                />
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
                className="w-full rounded-lg bg-slate-900 px-4 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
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
