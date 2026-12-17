"use client";

import { useEffect, useState, type FormEvent } from "react";

type Rate = { version: string; hourlyRate: string; effectiveAt: string };
type Report = {
  hasAward: boolean;
  quotedHours: string;
  nonHourlyQuoteLines: number;
  reviewedHours: string;
  openPunches: number;
  unreviewedPunches: number;
  unpricedHours: string;
  knownCost: string;
  rows: {
    process: string;
    quotedHours: string | null;
    reviewedHours: string | null;
    knownCost: string;
    unpricedHours: string;
  }[];
};
type View = { rate: Rate | null; report: Report; canEditRate: boolean };
type State = { kind: "loading" | "hidden" | "error" } | { kind: "ready"; view: View };

const button = "rounded-lg border border-[#416D91] px-3 py-2 text-sm font-semibold text-[#93C5FD] hover:bg-[#142E49] disabled:opacity-50";
const hours = (value: string | null) => value === null ? "—" : value.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
function money(value: string) {
  const [whole, fraction = "00"] = value.split(".");
  return "$" + whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",") + "." + fraction.padEnd(2, "0");
}

export default function ProjectLaborCost({ workspaceId, projectId }: { workspaceId: string; projectId: string }) {
  const [state, setState] = useState<State>({ kind: "loading" });
  const [reload, setReload] = useState(0);
  const [draft, setDraft] = useState("");
  const [problem, setProblem] = useState("");
  const [message, setMessage] = useState("");
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ workspaceId, projectId });
    void (async () => {
      try {
        const response = await fetch(`/api/projects/labor-cost?${query}`, { cache: "no-store", signal: controller.signal });
        if (controller.signal.aborted) return;
        if (response.status === 401 || response.status === 403) {
          setState({ kind: "hidden" });
          return;
        }
        if (!response.ok) throw new Error("Could not load labor cost.");
        const view: View = await response.json();
        if (!controller.signal.aborted) {
          setState({ kind: "ready", view });
          setDraft(view.rate?.hourlyRate ?? "");
        }
      } catch {
        if (!controller.signal.aborted) setState({ kind: "error" });
      }
    })();
    return () => controller.abort();
  }, [workspaceId, projectId, reload]);

  async function saveRate(event: FormEvent<HTMLFormElement>, rate: Rate | null) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setProblem("");
    setMessage("");
    try {
      const response = await fetch("/api/projects/labor-cost", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId, hourlyRate: draft.trim(), version: rate?.version ?? null }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || "Could not save the internal rate.");
      setMessage("Workspace internal rate saved.");
      setReload((value) => value + 1);
    } catch (cause) {
      setProblem(cause instanceof Error ? cause.message : "Could not save the internal rate.");
    } finally {
      setSaving(false);
    }
  }

  if (state.kind === "hidden") return null;
  const view = state.kind === "ready" ? state.view : null;
  const report = view?.report;

  return (
    <section aria-labelledby="labor-cost-heading" className="min-w-0 flex-1 basis-full rounded-lg border border-[#355979] bg-[#0B2036] p-4 xl:basis-[45%]">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h4 id="labor-cost-heading" className="font-semibold">Labor Cost</h4>
        <button type="button" className={button} disabled={saving || state.kind === "loading"} onClick={() => {
          setProblem("");
          setReload((value) => value + 1);
        }}>Refresh labor</button>
      </div>
      {state.kind === "loading" && <p role="status" className="mt-3 text-[#A7C4DC]">Loading labor cost…</p>}
      {state.kind === "error" && <p role="alert" className="mt-3 text-red-200">Could not load labor cost.</p>}
      {report && (
        <>
          <dl className="mt-3 grid gap-3 sm:grid-cols-3">
            <div>
              <dt className="text-[#A7C4DC]">Awarded hours</dt>
              <dd className="mt-1 text-lg font-semibold tabular-nums">{report.hasAward ? hours(report.quotedHours) : "No award"}</dd>
            </div>
            <div>
              <dt className="text-[#A7C4DC]">Reviewed hours</dt>
              <dd className="mt-1 text-lg font-semibold tabular-nums">{hours(report.reviewedHours)}</dd>
            </div>
            <div>
              <dt className="text-[#A7C4DC]">{Number(report.unpricedHours) > 0 ? "Known labor subtotal" : "Reviewed labor cost"}</dt>
              <dd className="mt-1 text-lg font-semibold tabular-nums">{money(report.knownCost)}</dd>
            </div>
          </dl>
          {Number(report.unpricedHours) > 0 && (
            <p className="mt-3 text-sm text-amber-200">{hours(report.unpricedHours)} reviewed hours are missing an internal rate. The dollar total is incomplete.</p>
          )}
          {!!(report.openPunches || report.unreviewedPunches) && (
            <p className="mt-2 text-xs text-[#A7C4DC]">
              Pending · {report.openPunches} open · {report.unreviewedPunches} closed and awaiting review
            </p>
          )}
          {report.nonHourlyQuoteLines > 0 && (
            <p className="mt-2 text-xs text-[#A7C4DC]">{report.nonHourlyQuoteLines} non-hourly quote lines excluded from awarded hours.</p>
          )}
          {report.rows.length > 0 && (
            <div className="mt-4 overflow-x-auto">
              <table className="w-full min-w-[360px] text-left text-xs">
                <thead className="text-[#A7C4DC]">
                  <tr><th scope="col" className="py-2 pr-3">Process</th><th scope="col" className="p-2">Awarded h</th>
                    <th scope="col" className="p-2">Reviewed h</th><th scope="col" className="py-2 pl-2">Known cost</th></tr>
                </thead>
                <tbody>
                  {report.rows.map((row) => (
                    <tr key={row.process.toLowerCase()} className="border-t border-[#284663]">
                      <th scope="row" className="py-2 pr-3 font-medium">{row.process}</th>
                      <td className="p-2 tabular-nums">{hours(row.quotedHours)}</td>
                      <td className="p-2 tabular-nums">{hours(row.reviewedHours)}</td>
                      <td className="py-2 pl-2 tabular-nums">
                        {row.reviewedHours === null ? "—" : money(row.knownCost)}
                        {Number(row.unpricedHours) > 0 && <span className="ml-2 text-amber-200">Partial</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
      {view && (
        <details className="mt-4 rounded-lg border border-[#284663] p-3">
          <summary className="cursor-pointer text-sm font-semibold">Workspace internal hourly rate</summary>
          <p className="mt-2 text-sm text-[#A7C4DC]">
            {view.rate ? `${money(view.rate.hourlyRate)} per hour · effective ${new Date(view.rate.effectiveAt).toLocaleString()}` : "No internal rate set."}
          </p>
          <p className="mt-1 text-xs text-[#A7C4DC]">Each punch uses the internal rate in effect at clock-in.</p>
          {view.canEditRate && (
            <form className="mt-3 flex flex-wrap items-end gap-3" onSubmit={(event) => void saveRate(event, view.rate)}>
              <label className="text-xs">New rate (USD per hour)
                <input required inputMode="decimal" value={draft} onChange={(event) => setDraft(event.target.value)}
                  disabled={saving} className="mt-1 block w-36 rounded-lg border border-[#416D91] bg-[#10263E] p-2 text-sm" />
              </label>
              <button type="submit" className={button} disabled={saving}>Save rate</button>
            </form>
          )}
          {problem && <p role="alert" className="mt-2 text-xs text-red-200">{problem}</p>}
          {message && <p role="status" className="mt-2 text-xs text-green-200">{message}</p>}
        </details>
      )}
    </section>
  );
}

// OPOSSUM reviewed time closeout v1
