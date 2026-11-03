"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

interface AuditEntry {
id: string;
workspace_id: string;
actor_user_id: string | null;
record_id: string | null;
module_key: string | null;
action: string;
previous_data: Record<string, unknown> | null;
new_data: Record<string, unknown> | null;
created_at: string;
}

interface ActivityResponse {
success: boolean;
count: number;
entries: AuditEntry[];
error?: string;
}

const ACTION_LABELS: Record<string, string> = {
"record.archived": "Record archived",
"record.restored": "Record restored",
"record.permanently_deleted": "Record permanently deleted",
};

function formatDate(value: string) {
return new Date(value).toLocaleString(undefined, {
dateStyle: "medium",
timeStyle: "short",
});
}

function formatAction(action: string) {
return ACTION_LABELS[action] ?? action.replaceAll(".", " ");
}

export default function ActivityPage() {
const [entries, setEntries] = useState<AuditEntry[]>([]);
const [count, setCount] = useState(0);
const [moduleFilter, setModuleFilter] = useState("all");
const [actionFilter, setActionFilter] = useState("all");
const [expanded, setExpanded] = useState<string | null>(null);
const [loading, setLoading] = useState(true);
const [error, setError] = useState("");

const loadActivity = useCallback(async () => {
  try {
  const params = new URLSearchParams({ limit: "50" });

  if (moduleFilter !== "all") {
    params.set("module", moduleFilter);
  }

  if (actionFilter !== "all") {
    params.set("action", actionFilter);
  }

  const response = await fetch(`/api/activity?${params.toString()}`);
  const data: ActivityResponse = await response.json();
setError("");
  if (!response.ok || !data.success) {
    throw new Error(data.error ?? "Unable to load activity.");
  }

  setEntries(data.entries);
  setCount(data.count);
} catch (err) {
  setError(
    err instanceof Error ? err.message : "Unable to load activity."
  );
} finally {
  setLoading(false);
}


}, [moduleFilter, actionFilter]);

useEffect(() => {
  const timer = window.setTimeout(() => {
    void loadActivity();
  }, 0);

  return () => window.clearTimeout(timer);
}, [loadActivity]);

const modules = Array.from(
new Set(entries.map((entry) => entry.module_key).filter(Boolean))
) as string[];

const actions = Array.from(
new Set(entries.map((entry) => entry.action))
);

return (
  <main className="min-h-screen bg-[#f5f5ef] text-[#30372d]">
    <div className="mx-auto max-w-6xl px-6 py-10">
      <header className="mb-10 flex flex-wrap items-center justify-between gap-4">
        <div>
         <Link
  href="/"
  className="text-sm font-semibold tracking-widest text-[#647251]"
>
  OPOSSUM CORE
</Link>

          <h1 className="mt-3 text-3xl font-semibold tracking-tight">
            Activity Center
          </h1>


        <p className="mt-2 text-sm text-[#777c70]">
          Business activity, record history, and operational oversight.
        </p>
      </div>

      <button
        type="button"
        onClick={() => void loadActivity()}
        disabled={loading}
        className="rounded-xl border border-[#deded3] bg-white px-4 py-2.5 text-sm font-medium hover:bg-[#f0f1e9] disabled:opacity-50"
      >
        {loading ? "Refreshing..." : "↻ Refresh"}
      </button>
    </header>

    <section className="mb-8 grid gap-4 sm:grid-cols-2">
      <div className="rounded-2xl border border-[#deded3] bg-white p-6">
        <p className="text-sm text-[#777c70]">Retrieved activity</p>
        <p className="mt-2 text-3xl font-semibold">{count}</p>
        <p className="mt-1 text-xs text-[#85897c]">
          Events matching current filters
        </p>
      </div>

      <div className="rounded-2xl border border-[#deded3] bg-white p-6">
        <p className="text-sm text-[#777c70]">Activity modules</p>
        <p className="mt-2 text-3xl font-semibold">{modules.length}</p>
        <p className="mt-1 text-xs text-[#85897c]">
          Modules represented in this result set
        </p>
      </div>
    </section>

    <section className="mb-6 rounded-2xl border border-[#deded3] bg-white p-5">
      <div className="mb-4">
        <h2 className="font-semibold">Filter activity</h2>
        <p className="mt-1 text-xs text-[#85897c]">
          Narrow the timeline by module or action.
        </p>
      </div>

      <div className="grid gap-4 sm:grid-cols-2">
        <label className="text-sm font-medium">
          Module
          <select
            value={moduleFilter}
            onChange={(event) => setModuleFilter(event.target.value)}
            className="mt-2 w-full rounded-xl border border-[#deded3] bg-[#fafaf6] px-3 py-2.5"
          >
            <option value="all">All modules</option>
            {modules.map((module) => (
              <option key={module} value={module}>
                {module}
              </option>
            ))}
          </select>
        </label>

        <label className="text-sm font-medium">
          Action
          <select
            value={actionFilter}
            onChange={(event) => setActionFilter(event.target.value)}
            className="mt-2 w-full rounded-xl border border-[#deded3] bg-[#fafaf6] px-3 py-2.5"
          >
            <option value="all">All actions</option>
            {actions.map((action) => (
              <option key={action}
                value={action}
              >
                {formatAction(action)}
              </option>
            ))}
          </select>
        </label>
      </div>
    </section>

    <section className="rounded-2xl border border-[#deded3] bg-white p-6">
      <div className="mb-6 flex items-center justify-between">
        <div>
          <h2 className="text-lg font-semibold">Activity timeline</h2>
          <p className="mt-1 text-xs text-[#85897c]">
            Most recent events appear first.
          </p>
        </div>

        <span className="rounded-full bg-[#edf0e7] px-3 py-1 text-xs font-medium text-[#647251]">
          {entries.length} shown
        </span>
      </div>

      {loading && (
        <p className="py-10 text-center text-sm text-[#777c70]">
          Loading activity...
        </p>
      )}

      {error && (
        <div className="rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-700">
          {error}
        </div>
      )}

      {!loading && !error && entries.length === 0 && (
        <p className="py-10 text-center text-sm text-[#777c70]">
          No activity found for these filters.
        </p>
      )}

      <div className="space-y-4">
        {!loading &&
          !error &&
          entries.map((entry) => (
            <article
              key={entry.id}
              className="rounded-xl border border-[#e8e8df] bg-[#fdfdf9] p-4"
            >
              <button
                type="button"
                onClick={() =>
                  setExpanded(expanded === entry.id ? null : entry.id)
                }
                className="flex w-full flex-wrap items-center justify-between gap-3 text-left"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-full bg-[#edf0e7] px-2.5 py-1 text-xs font-medium text-[#647251]">
                      {entry.module_key ?? "System"}
                    </span>

                    <span className="text-sm font-semibold">
                      {formatAction(entry.action)}
                    </span>
                  </div>

                  <p className="mt-2 text-xs text-[#85897c]">
                    {formatDate(entry.created_at)}
                  </p>

                  <p className="mt-1 break-all text-xs text-[#85897c]">
                    Actor: {entry.actor_user_id ?? "System"}
                  </p>
                </div>

                <span className="text-sm text-[#647251]">
                  {expanded === entry.id ? "− Hide details" : "+ Details"}
                </span>
              </button>

              {expanded === entry.id && (
                <div className="mt-5 grid gap-4 border-t border-[#e8e8df] pt-4 lg:grid-cols-2">
                  <div>
                    <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-[#777c70]">
                      Previous data
                    </h3>
                    <pre className="overflow-x-auto rounded-xl bg-[#f1f1e9] p-3 text-xs leading-5">
                      {JSON.stringify(entry.previous_data, null, 2) ?? "null"}
                    </pre>
                  </div>

                  <div>
                    <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-[#777c70]">
                      New data
                    </h3>
                    <pre className="overflow-x-auto rounded-xl bg-[#f1f1e9] p-3 text-xs leading-5">
                      {JSON.stringify(entry.new_data, null, 2) ?? "null"}
                    </pre>
                  </div>

                  <div className="lg:col-span-2">
                    <p className="break-all text-xs text-[#85897c]">
                      Audit ID: {entry.id}
                    </p>
                    <p className="break-all text-xs text-[#85897c]">
                      Record ID: {entry.record_id ?? "Not associated with a record"}
                    </p>
                  </div>
                </div>
              )}
            </article>
          ))}
      </div>
    </section>

    <footer className="mt-8 border-t border-[#deded3] py-5 text-xs text-[#85897c]">
      OPOSSUM CORE · Activity & oversight · Version 0.1
    </footer>
  </div>
</main>
);
}
