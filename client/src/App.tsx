import { useEffect, useState } from 'react';

interface HealthResponse {
  status: string;
  time: string;
}

export function App() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    fetch('/api/health')
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json() as Promise<HealthResponse>;
      })
      .then(setHealth)
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Failed to reach server');
      });
  }, []);

  return (
    <main className="min-h-screen flex items-center justify-center p-6">
      <div
        className="w-full max-w-md rounded-2xl p-7 border shadow-sm space-y-5"
        style={{ background: 'var(--panel)', borderColor: 'var(--line)' }}
      >
        <div className="flex items-center gap-2.5 font-bold text-lg tracking-tight">
          <span
            className="w-7 h-7 rounded-lg grid place-items-center text-sm"
            style={{ background: 'var(--ink)', color: 'var(--panel)' }}
          >
            ✓
          </span>
          Studyboard
        </div>

        <div className="space-y-1.5">
          <h1 className="text-3xl font-bold tracking-tight leading-tight">
            Study together.
            <span className="block opacity-45">One lap at a time.</span>
          </h1>
          <p className="text-sm" style={{ color: 'var(--soft)' }}>
            Phase 1 scaffold: Go single-binary server + React/Vite SPA.
          </p>
        </div>

        <div
          className="rounded-xl px-4 py-3 text-sm flex items-center justify-between"
          style={{ background: 'var(--panel2)' }}
        >
          <span style={{ color: 'var(--soft)' }}>Go API (/api/health)</span>
          {error ? (
            <span className="font-semibold text-rose-500">Error: {error}</span>
          ) : health ? (
            <span className="font-semibold flex items-center gap-2">
              <span
                className="w-2 h-2 rounded-full inline-block"
                style={{ background: 'var(--sage)' }}
              />
              {health.status}
            </span>
          ) : (
            <span style={{ color: 'var(--soft)' }}>Checking…</span>
          )}
        </div>
      </div>
    </main>
  );
}
