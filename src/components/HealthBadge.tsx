"use client";

import { useEffect, useState } from "react";

interface HealthResponse {
  status: "OK" | "ERROR";
  timestamp: string;
  database: "connected" | "disconnected";
  uptime_seconds?: number;
  error?: string;
}

export function HealthBadge() {
  const [data, setData] = useState<HealthResponse | null>(null);
  const [loading, setLoading] = useState(true);

  async function checkHealth() {
    setLoading(true);
    try {
      const res = await fetch("/api/health", { cache: "no-store" });
      const json: HealthResponse = await res.json();
      setData(json);
    } catch {
      setData({
        status: "ERROR",
        timestamp: new Date().toISOString(),
        database: "disconnected",
        error: "Health endpoint unreachable.",
      });
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void checkHealth();
  }, []);

  const isHealthy = data?.status === "OK";

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5 shadow-sm">
      <div className="flex items-center justify-between gap-4">
        <div>
          <p className="text-xs font-semibold uppercase tracking-wide text-slate-500">
            System Health (/api/health)
          </p>
          <div className="mt-1 flex items-center gap-2">
            <span
              className={`inline-block h-2.5 w-2.5 rounded-full ${
                loading
                  ? "bg-amber-400"
                  : isHealthy
                    ? "bg-emerald-500"
                    : "bg-rose-500"
              }`}
            />
            <span className="text-sm font-medium text-slate-900">
              {loading
                ? "Checking database connection..."
                : isHealthy
                  ? "Online — Database Connected"
                  : `Degraded — ${data?.error ?? "Database disconnected"}`}
            </span>
          </div>
        </div>
        <button
          type="button"
          onClick={() => void checkHealth()}
          className="rounded-lg border border-slate-300 bg-slate-50 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-100"
        >
          Refresh
        </button>
      </div>
      {data && (
        <dl className="mt-4 grid grid-cols-2 gap-3 border-t border-slate-100 pt-3 text-xs text-slate-600 sm:grid-cols-3">
          <div>
            <dt className="text-slate-400">Status</dt>
            <dd className="font-mono font-semibold text-slate-800">
              {data.status}
            </dd>
          </div>
          <div>
            <dt className="text-slate-400">Database</dt>
            <dd className="font-mono font-semibold text-slate-800">
              {data.database}
            </dd>
          </div>
          <div>
            <dt className="text-slate-400">Checked At (UTC)</dt>
            <dd className="font-mono text-slate-800">
              {new Date(data.timestamp).toLocaleTimeString("en-GB", {
                timeZone: "UTC",
              })}
            </dd>
          </div>
        </dl>
      )}
    </div>
  );
}
