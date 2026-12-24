"use client";

import Link from "next/link";
import { Fragment, useSyncExternalStore, useEffect, useRef, useState, type FormEvent } from "react";
import { ModuleHeader, ModulePage } from "@/components/ui/OpossumUI";
import { getModuleDefinition } from "@/lib/config/modules";

type Allocation = { name: string; seconds: number };
type ProjectSnapshot = { projectId: string | null; projectReference: string | null; projectName: string | null };
type ShiftView = {
  active: ({ id: string; clockIn: string } & ProjectSnapshot) | null;
  projects: { id: string; reference: string; name: string }[];
  processes: string[];
  canReview: boolean;
  canPunch: boolean;
  shifts: ({
    id: string;
    workerName: string;
    clockIn: string;
    clockOut: string | null;
    reviewedAt: string | null;
    seconds: number;
    totalSeconds: number | null;
    allocations: Allocation[];
  } & ProjectSnapshot)[];
};
type Selection = { date: string; zone: string };
type Action = "clock_in" | "switch_project" | "clock_out" | "review";
const panel = "rounded-xl border border-[#3A4E64] bg-[#10243B] p-4 sm:p-6";
const button = "rounded-lg border border-[#E87979]/45 bg-[#2C2538] px-4 py-2 text-sm font-semibold text-[#F6B1B1] hover:bg-[#3E2B40] disabled:opacity-50";
const input = "mt-1 block rounded-lg border border-[#3A5268] bg-[#0B1A2B] px-3 py-2 text-sm";

function dayInZone(zone: string) {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: zone, year: "numeric", month: "2-digit", day: "2-digit",
  }).formatToParts(new Date());
  const values = new Map(parts.map((part) => [part.type, part.value]));
  return `${values.get("year")}-${values.get("month")}-${values.get("day")}`;
}

function duration(seconds: number) {
  if (seconds < 60) return `${seconds}s`;
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor(seconds / 60) % 60;
  return `${hours}h ${minutes}m`;
}

async function load(workspaceId: string, selection: Selection, signal?: AbortSignal): Promise<ShiftView> {
  const query = new URLSearchParams({ workspaceId, date: selection.date, zone: selection.zone });
  const response = await fetch(`/api/people/time?${query}`, { cache: "no-store", signal });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Could not load shift history.");
  return result;
}

export default function TimeClock({ workspaceId }: { workspaceId: string }) {
  return <WorkspaceClock key={workspaceId} workspaceId={workspaceId} />;
}

const subscribe = () => () => {};
function WorkspaceClock({ workspaceId }: { workspaceId: string }) {
  const mounted = useSyncExternalStore(subscribe, () => true, () => false);
  const [filter, setFilter] = useState<Selection>(() => {
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
    return { date: dayInZone(zone), zone };
  });
  const [selection, setSelection] = useState<Selection>(filter);
  const [result, setResult] = useState<ShiftView | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [projectId, setProjectId] = useState("");
  const [reviewId, setReviewId] = useState<string | null>(null);
  const lock = useRef(false);
  const retry = useRef<{ signature: string; id: string } | null>(null);

  useEffect(() => {
    const controller = new AbortController();

    void load(workspaceId, selection, controller.signal).then((data) => {
      if (!controller.signal.aborted) setResult(data);
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) {
        setResult(null);
        setError(cause instanceof Error ? cause.message : "Could not load shift history.");
      }
    }).finally(() => {
      if (!controller.signal.aborted) setLoading(false);
    });
    return () => controller.abort();
  }, [workspaceId, selection]);

  async function save(action: Action, target?: string, details: { projectId?: string; allocations?: Allocation[] } = {}) {
    if (loading || lock.current) return;
    lock.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    const signature = JSON.stringify({ action, target, details });
    const request = retry.current?.signature === signature ? retry.current : { signature, id: crypto.randomUUID() };
    retry.current = request;
    try {
      const response = await fetch("/api/people/time", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId, action, shiftId: target ?? request.id, requestId: request.id, ...details }),
      });
      const responseData = await response.json();
      if (!response.ok) throw new Error(responseData.error || "Could not save the shift.");
      retry.current = null;
      setProjectId("");
      setReviewId(null);
      setNotice(action === "clock_in" ? "Clocked in to the project." : action === "clock_out" ? "Clocked out."
        : action === "switch_project" ? "Switched projects." : "Project time reviewed.");
      try {
        setResult(await load(workspaceId, selection));
      } catch {
        setResult(null);
        setError("The shift was saved. Refresh the review to see the latest clock status.");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the shift.");
    } finally {
      lock.current = false;
      setBusy(false);
    }
  }

  function applyFilter(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setLoading(true);
    setError("");
    setSelection({ date: filter.date, zone: filter.zone.trim() });
  }

  const formatTime = (value: string) => {
    try {
      return new Intl.DateTimeFormat(undefined, {
        timeZone: selection?.zone, month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
      }).format(new Date(value));
    } catch {
      return "";
    }
  };
  const closedSeconds = result?.shifts.reduce((sum, shift) => shift.clockOut ? sum + shift.seconds : sum, 0) ?? 0;

  return (
    <ModulePage>
      <ModuleHeader module={{ ...getModuleDefinition("people"), name: "People · Time clock", description: "Track and review actual work shifts and project labor.", status: "Connected" }} />
      <Link href="/people" className="w-fit text-sm font-semibold text-[#F6B1B1] hover:underline">&larr; Back to People</Link>
      {error && <p role="alert" className="rounded-lg border border-red-400/40 bg-red-950/40 p-3 text-sm text-red-200">{error}</p>}
      {notice && <p role="status" className="rounded-lg border border-green-400/30 bg-green-950/35 p-3 text-sm text-green-200">{notice}</p>}
      <section className={panel} aria-labelledby="clock-heading">
        <h1 id="clock-heading" className="text-xl font-semibold">Time Clock</h1>
        {result && (
          <>
            <p className="mt-2 text-sm text-[#AFC7DC]">
              {result.active ? `Clocked in ${formatTime(result.active.clockIn)} · ${selection?.zone}` : "Clocked out"}
            </p>
            {result.active && <p className="mt-1 text-sm text-[#E8F2FF]">
              {result.active.projectId ? `${result.active.projectReference} · ${result.active.projectName}` : "Project unassigned"}
            </p>}
            {result.canPunch && (
              <div className="mt-4 flex flex-wrap items-end gap-3">
                <label className="min-w-56 text-sm">{result.active ? "Switch to project" : "Project"}
                  <select value={projectId} disabled={busy || loading} className={input} onChange={(event) => setProjectId(event.target.value)}>
                    <option value="">Choose a project</option>
                    {result.projects.filter((project) => project.id !== result.active?.projectId).map((project) =>
                      <option key={project.id} value={project.id}>{project.reference} · {project.name}</option>
                    )}
                  </select>
                </label>
                <button type="button" className={button} disabled={busy || loading || !projectId}
                  onClick={() => void save(result.active ? "switch_project" : "clock_in", result.active?.id, { projectId })}>
                  {result.active ? "Switch project" : "Clock in"}
                </button>
                {result.active && <button type="button" className={button} disabled={busy || loading}
                  onClick={() => void save("clock_out", result.active?.id)}>Clock out</button>}
              </div>
            )}
          </>
        )}
        {!result && loading && <p role="status" className="mt-2 text-sm">Loading clock status…</p>}
      </section>
      <section className={panel} aria-labelledby="shift-review-heading">
        <h2 id="shift-review-heading" className="text-xl font-semibold">{result?.canReview ? "Daily Labor Review" : "Shift History"}</h2>
        <form onSubmit={applyFilter} className="mt-3 flex flex-wrap items-end gap-3">
          <label className="text-sm">Day
            <input required type="date" value={mounted ? filter.date : ""} disabled={busy} className={input}
              onChange={(event) => setFilter({ ...filter, date: event.target.value })} />
          </label>
          <label className="text-sm">Time zone
            <input required value={mounted ? filter.zone : ""} disabled={busy} className={input} placeholder="America/Chicago"
              onChange={(event) => setFilter({ ...filter, zone: event.target.value })} />
          </label>
          <button type="submit" disabled={busy || !mounted} className={button}>Load shifts</button>
        </form>
        {loading && result && <p role="status" className="mt-3 text-sm">Refreshing shifts…</p>}
        {result && !loading && (
          <>
            <p className="mt-3 text-sm text-[#AFC7DC]">Closed time on this day · {duration(closedSeconds)}</p>
            {result.shifts.length ? (
              <div className="mt-3 overflow-x-auto rounded-lg border border-[#355979]">
                <table className="w-full min-w-[620px] text-left text-sm">
                  <thead className="bg-[#142E49] text-[#AFC7DC]">
                    <tr>
                      <th scope="col" className="p-3">Team member</th><th scope="col" className="p-3">Project</th><th scope="col" className="p-3">Clock in</th>
                      <th scope="col" className="p-3">Clock out</th><th scope="col" className="p-3">Time on this day</th>
                      <th scope="col" className="p-3">Review</th>
                    </tr>
                  </thead>
                  <tbody>
                    {result.shifts.map((shift) => (
                      <Fragment key={shift.id}>
                      <tr className="border-t border-[#355979]">
                        <th scope="row" className="p-3 font-medium">{shift.workerName}</th>
                        <td className="p-3">{shift.projectId ? `${shift.projectReference} · ${shift.projectName}` : "Unassigned"}</td>
                        <td className="p-3">{formatTime(shift.clockIn)}</td>
                        <td className="p-3">{shift.clockOut ? formatTime(shift.clockOut) : <span className="text-amber-200">Still open</span>}</td>
                        <td className="p-3 tabular-nums">{duration(shift.seconds)}</td>
                        <td className="p-3">
                          {shift.reviewedAt ? "Reviewed"
                            : !shift.clockOut ? <span className="text-[#AFC7DC]">Awaiting clock-out</span>
                            : result.canReview ? (
                              <button type="button" className={button} disabled={busy}
                                onClick={() => {
                                  if (shift.projectId) setReviewId(reviewId === shift.id ? null : shift.id);
                                  else void save("review", shift.id);
                                }}>{shift.projectId ? (reviewId === shift.id ? "Close review" : "Split process time") : "Mark reviewed"}</button>
                            ) : "Awaiting review"}
                        </td>
                      </tr>
                      {reviewId === shift.id && result.canReview && !shift.reviewedAt && shift.totalSeconds !== null && (
                        <tr><td colSpan={6} className="p-3">
                          <ProcessReview totalSeconds={shift.totalSeconds} processes={result.processes} busy={busy}
                            onSave={(allocations) => void save("review", shift.id, { allocations })} />
                        </td></tr>
                      )}
                      {shift.allocations.length > 0 && <tr><td colSpan={6} className="px-3 pb-3 text-xs text-[#AFC7DC]">
                        {shift.allocations.map((allocation) => `${allocation.name} · ${duration(allocation.seconds)}`).join(" | ")}
                      </td></tr>}
                      </Fragment>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : <p className="mt-3 text-sm text-[#AFC7DC]">No shifts on this day.</p>}
          </>
        )}
      </section>
    </ModulePage>
  );
}

function parseDuration(value: string) {
  const match = /^(\d{1,5}):([0-5]\d)(?::([0-5]\d))?$/.exec(value.trim());
  return match ? Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3] ?? 0) : -1;
}

function timeEntry(seconds: number) {
  return [Math.floor(seconds / 3600), Math.floor(seconds / 60) % 60, seconds % 60]
    .map((value) => String(value).padStart(2, "0")).join(":");
}

function ProcessReview({ totalSeconds, processes, busy, onSave }: {
  totalSeconds: number; processes: string[]; busy: boolean; onSave: (allocations: Allocation[]) => void;
}) {
  const [rows, setRows] = useState<{ name: string; time: string }[]>(() =>
    totalSeconds === 0 ? [] : [{ name: "", time: timeEntry(totalSeconds) }]
  );
  const allocations = rows.map(({ name, time }) => ({ name, seconds: parseDuration(time) }));
  const allocated = allocations.reduce((sum, entry) => sum + Math.max(entry.seconds, 0), 0);
  const valid = allocations.every((entry) => entry.name && entry.seconds > 0) &&
    new Set(allocations.map((entry) => entry.name)).size === allocations.length && allocated === totalSeconds;

  return (
    <form className="space-y-2 rounded-lg border border-[#355979] p-3" onSubmit={(event) => {
      event.preventDefault();
      if (valid && !busy) onSave(allocations);
    }}>
      <p className="text-sm font-semibold">Project punch time · {timeEntry(totalSeconds)}</p>
      {rows.map((row, index) => (
        <div key={index} className="flex flex-wrap items-end gap-2">
          <label className="text-sm">Shop process
            <select required disabled={busy} value={row.name} className={input}
              onChange={(event) => setRows((current) => current.map((item, at) =>
                at === index ? { ...item, name: event.target.value } : item))}>
              <option value="">Choose a process</option>
              {processes.map((process) => <option key={process} value={process}>{process}</option>)}
            </select>
          </label>
          <label className="text-sm">Time (H:MM:SS)
            <input required disabled={busy} value={row.time} className={input}
              onChange={(event) => setRows((current) => current.map((item, at) =>
                at === index ? { ...item, time: event.target.value } : item))} />
          </label>
          <button type="button" className={button} disabled={busy}
            onClick={() => setRows((current) => current.filter((_, at) => at !== index))}>Remove</button>
        </div>
      ))}
      <p className="text-xs text-[#AFC7DC]">
        {allocated > totalSeconds ? `Over by ${timeEntry(allocated - totalSeconds)}` : `Unassigned time · ${timeEntry(totalSeconds - allocated)}`}
      </p>
      <div className="flex flex-wrap gap-2">
        {totalSeconds > 0 && (
          <button type="button" disabled={busy || rows.length >= Math.min(50, processes.length)} className={button}
            onClick={() => setRows((current) => [...current, { name: "", time: timeEntry(Math.max(totalSeconds - allocated, 0)) }])}>
            Add process
          </button>
        )}
        <button type="submit" className={button} disabled={busy || !valid}>Confirm process time</button>
      </div>
    </form>
  );
}

// OPOSSUM reviewed time closeout v1
