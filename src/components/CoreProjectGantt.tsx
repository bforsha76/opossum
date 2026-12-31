"use client";

import Link from "next/link";
import { useState } from "react";
import { scheduleHealth, type Operations, type PortfolioRow, type PortfolioMilestone } from "@/lib/dashboard/operations";
import {
  ganttAddDays, ganttCenter, ganttPlacement, ganttRange, ganttTaskCompletion, ganttTicks, validGanttDay,
  type GanttRange, type GanttSpan,
} from "@/lib/dashboard/gantt";

type Model = { today: string; data: Operations | null; loading: boolean; error: string; updated: number; refresh: () => void };
const button = "rounded-lg border border-[#416D91] px-3 py-2 text-sm text-[#E8F2FF] hover:bg-[#173B5B] disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-[#9BD6F2]";
const field = "min-w-0 rounded-lg border border-[#416D91] bg-[#08182B] px-3 py-2 text-sm text-[#E8F2FF]";
const dayText = (day: string | null | undefined) => validGanttDay(day)
  ? new Date(day + "T12:00:00Z").toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" })
  : "Not set";
const fullDate = (day: string) => new Date(day + "T12:00:00Z").toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const statusText = (s: string) => s.replaceAll("_", " ");
const projectHref = (id: string) => "/projects/" + encodeURIComponent(id);
const validAnchor = (day: string) => validGanttDay(day) && day >= "1900-01-01" && day <= "2099-12-31";
const errorDate = (p: PortfolioRow) => (p.start != null && !validGanttDay(p.start)) ||
  (p.due != null && !validGanttDay(p.due)) || (validGanttDay(p.start) && validGanttDay(p.due) && p.start > p.due);

function GridLines({ range, today }: { range: GanttRange; today: string }) {
  const marker = ganttCenter(today, range);
  return <div aria-hidden="true" className="pointer-events-none absolute inset-0">
    {ganttTicks(range).map(t => <span key={t.day} className="absolute inset-y-0 border-l border-[#294A70]" style={{ left: t.left + "%" }} />)}
    {marker !== null && <span className="absolute inset-y-0 z-10 border-l-2 border-dashed border-[#76DCC7]" style={{ left: marker + "%" }} />}
  </div>;
}
function ProjectTrack({ project, range, today }: { project: PortfolioRow; range: GanttRange; today: string }) {
  const place = ganttPlacement(project.start, project.due, range);
  const overdue = validGanttDay(project.due) && project.due < today;
  const color = project.status === "on_hold" ? "#F2B86B" : overdue ? "#E87979" : "#60A5FA";
  const label = project.name + " · Start " + dayText(project.start) + " · Target " + dayText(project.due);
  return <div className="relative min-h-14 bg-[#0B2036]">
    <GridLines range={range} today={today} />
    {place.kind === "bar" ? <Link href={projectHref(project.id)} aria-label={label} title={label}
      className="absolute top-4 z-20 flex h-6 min-w-0 items-center overflow-hidden rounded-sm border border-white/20 px-1 text-[11px] font-semibold text-[#071525] focus-visible:outline-2 focus-visible:outline-white"
      style={{ left: place.left + "%", width: place.width + "%", backgroundColor: color }}>
      {place.width >= 17 && <span className="truncate">{place.clippedStart ? "‹ " : ""}{project.reference}{place.clippedEnd ? " ›" : ""}</span>}
    </Link> : place.kind === "start" || place.kind === "due" ? <Link href={projectHref(project.id)} aria-label={label + (place.kind === "start" ? " · Start only" : " · Target only")} title={label}
      className="absolute top-3 z-20 flex h-8 w-7 -translate-x-1/2 items-center justify-center rounded focus-visible:outline-2 focus-visible:outline-white"
      style={{ left: place.left + "%" }}><span className="h-3 w-3 rotate-45 border border-[#E8F2FF]" style={{ backgroundColor: color }} /></Link>
      : <span className="relative z-10 inline-block rounded bg-[#0B2036]/90 px-3 py-4 text-xs text-[#A7C4DC]">{"message" in place ? place.message : ""}</span>}
  </div>;
}
function MilestoneTrack({ milestone, range, today, projectId }: { milestone: PortfolioMilestone; range: GanttRange; today: string; projectId: string }) {
  const left = ganttCenter(milestone.due, range);
  const color = milestone.due < today ? "#E87979" : "#F2B86B";
  return <div className="relative min-h-11 bg-[#0B2036]">
    <GridLines range={range} today={today} />
    {left === null ? <span className="relative px-3 py-3 text-xs text-[#A7C4DC]">{validGanttDay(milestone.due) ? "Outside range" : "Check milestone date"}</span> :
      <Link href={projectHref(projectId)} aria-label={milestone.name + " · Target " + dayText(milestone.due)} title={milestone.name + " · " + dayText(milestone.due)}
        className="absolute top-1.5 z-20 flex h-8 w-7 -translate-x-1/2 items-center justify-center rounded focus-visible:outline-2 focus-visible:outline-white"
        style={{ left: left + "%" }}><span className="h-3 w-3 rotate-45 border border-[#E8F2FF]" style={{ backgroundColor: color }} /></Link>}
  </div>;
}

export default function CoreProjectGantt({ model }: { model: Model }) {
  const [span, setSpan] = useState<GanttSpan>(30);
  const [anchor, setAnchor] = useState("");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState("all");
  const [schedule, setSchedule] = useState("all");
  const [expanded, setExpanded] = useState<string[]>([]);
  const today = model.today;
  const actualStart = validGanttDay(today) ? (anchor || ganttAddDays(today, span === 7 ? -1 : span === 30 ? -7 : -14)) : "";
  const range = actualStart ? ganttRange(actualStart, span) : null;
  const rows = model.data?.portfolio ?? [];
  const statuses = [...new Set(rows.map(p => p.status))].sort();
  const filtered = rows.filter(p => {
    const text = (p.name + " " + p.reference).toLowerCase();
    if (search.trim() && !text.includes(search.trim().toLowerCase())) return false;
    if (status !== "all" && p.status !== status) return false;
    if (schedule === "overdue") return validGanttDay(p.due) && p.due < today;
    if (schedule === "incomplete") return !validGanttDay(p.start) || !validGanttDay(p.due) || errorDate(p);
    if (schedule === "overlap") return !!range && ["bar", "start", "due"].includes(ganttPlacement(p.start, p.due, range).kind);
    return true;
  });
  function step(direction: number) {
    if (!range) return;
    const next = ganttAddDays(range.start, direction * span);
    if (validAnchor(next)) setAnchor(next);
  }
  const toggle = (id: string) => setExpanded(old => old.includes(id) ? old.filter(x => x !== id) : [...old, id]);
  return <section id="project-gantt" aria-labelledby="core-gantt-title" className="min-w-0 rounded-2xl border border-[#284663] bg-[#10263E] p-5 sm:p-6">
    <header className="mb-4 flex flex-wrap items-start justify-between gap-3">
      <div>
        <h2 id="core-gantt-title" className="text-xl font-semibold text-[#E8F2FF]">Live project Gantt chart</h2>
        <p className="mt-1 text-sm text-[#A7C4DC]">Recorded project dates and open, dated milestones.</p>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {model.updated > 0 && <span className="text-xs text-[#A7C4DC]">Updated {new Date(model.updated).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}</span>}
        <button type="button" className={button} onClick={model.refresh}>Refresh</button>
      </div>
    </header>
    <div className="mb-4 flex flex-wrap items-end gap-2">
      <div className="flex gap-1" role="group" aria-label="Timeline range">
        {([["Week", 7], ["Month", 30], ["Quarter", 90]] as const).map(([label, days]) =>
          <button type="button" key={days} className={button + (span === days ? " bg-[#235075]" : "")} aria-pressed={span === days} onClick={() => setSpan(days)}>{label}</button>)}
      </div>
      <button type="button" className={button} aria-label="Previous timeline period" disabled={!range} onClick={() => step(-1)}>‹</button>
      <button type="button" className={button} disabled={!today} onClick={() => setAnchor("")}>Today</button>
      <button type="button" className={button} aria-label="Next timeline period" disabled={!range} onClick={() => step(1)}>›</button>
      <label className="grid gap-1 text-xs text-[#A7C4DC]">Timeline start<input type="date" min="1900-01-01" max="2099-12-31" value={actualStart} className={field}
        onChange={e => { if (validAnchor(e.target.value)) setAnchor(e.target.value); }} /></label>
      <label className="grid min-w-0 flex-1 gap-1 text-xs text-[#A7C4DC]">Project search<input type="search" value={search} onChange={e => setSearch(e.target.value)} placeholder="Name or reference" className={field} /></label>
      <label className="grid gap-1 text-xs text-[#A7C4DC]">Project status<select value={status} onChange={e => setStatus(e.target.value)} className={field}>
        <option value="all">All statuses</option>{statuses.map(s => <option key={s} value={s}>{statusText(s)}</option>)}</select></label>
      <label className="grid gap-1 text-xs text-[#A7C4DC]">Schedule<select value={schedule} onChange={e => setSchedule(e.target.value)} className={field}>
        <option value="all">All projects</option><option value="overlap">In displayed range</option><option value="overdue">Overdue target</option><option value="incomplete">Missing or invalid dates</option>
      </select></label>
    </div>
    {model.loading || !range ? <p role="status" className="text-sm text-[#A7C4DC]">Loading workspace schedule…</p>
      : model.error || !model.data ? <p role="alert" className="text-sm text-rose-200">{model.error || "Workspace schedule unavailable."}</p>
      : <>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[#A7C4DC]">
          <span className="font-semibold text-[#E8F2FF]">{fullDate(range.start)} – {fullDate(range.end)} · {filtered.length} of {rows.length} loaded projects</span>
          <span>Today: {dayText(today)} · Refreshes every 60 seconds while active</span>
        </div>
        <div className="mb-3 flex flex-wrap gap-x-4 gap-y-2 text-xs text-[#A7C4DC]">
          <span className="flex items-center gap-1.5"><i aria-hidden="true" className="inline-block h-2.5 w-5 rounded-sm bg-[#60A5FA]" />Project dates</span>
          <span className="flex items-center gap-1.5"><i aria-hidden="true" className="inline-block h-2.5 w-5 rounded-sm bg-[#E87979]" />Overdue</span>
          <span className="flex items-center gap-1.5"><i aria-hidden="true" className="inline-block h-2.5 w-5 rounded-sm bg-[#F2B86B]" />On hold</span>
          <span className="flex items-center gap-1.5"><i aria-hidden="true" className="inline-block h-2 w-2 rotate-45 bg-[#F2B86B]" />Milestone or single date</span>
          <span className="flex items-center gap-1.5"><i aria-hidden="true" className="inline-block h-4 border-l-2 border-dashed border-[#76DCC7]" />Today</span>
        </div>
        {model.data.portfolioCount > rows.length && <p className="mb-2 text-xs text-amber-200">Showing {rows.length} of {model.data.portfolioCount} open projects. Filters apply to loaded projects.</p>}
        {!filtered.length ? <p className="text-sm text-[#A7C4DC]">No projects match these filters.</p> :
          <div className="max-w-full overflow-x-auto rounded-lg border border-[#294A70] focus-visible:outline-2 focus-visible:outline-[#9BD6F2]" tabIndex={0} role="region" aria-label="Scrollable project timeline">
            <table className="w-full min-w-[760px] table-fixed text-left text-sm">
              <colgroup><col className="w-[16rem]" /><col /></colgroup>
              <thead><tr>
                <th scope="col" className="sticky left-0 z-30 border-b border-r border-[#294A70] bg-[#10263E] p-3 text-xs font-semibold text-[#A7C4DC]">Project and task completion</th>
                <th scope="col" className="border-b border-[#294A70] bg-[#0B2036]">
                  <div className="relative h-11 font-normal"><GridLines range={range} today={today} />
                    {ganttTicks(range).map(t => <time key={t.day} dateTime={t.day} className="absolute top-3 z-20 whitespace-nowrap pl-1 text-xs text-[#A7C4DC]" style={{ left: t.left + "%" }}>{dayText(t.day)}</time>)}
                  </div>
                </th>
              </tr></thead>
              {filtered.map(p => {
                const taskPercent = ganttTaskCompletion(p.tasks, p.completed);
                const health = errorDate(p) ? "Check dates" : scheduleHealth(p, today, ganttAddDays(today, 7));
                const milestones = Array.isArray(p.milestones) ? p.milestones : [];
                const count = typeof p.milestoneCount === "number" ? p.milestoneCount : milestones.length;
                const opened = expanded.includes(p.id);
                return <tbody key={p.id} className="border-b border-[#294A70] last:border-b-0">
                  <tr>
                    <th scope="row" className="sticky left-0 z-30 border-r border-[#294A70] bg-[#10263E] px-3 py-2 font-normal">
                      <Link href={projectHref(p.id)} className="block break-words font-semibold text-[#E8F2FF] hover:text-[#76C7FF] hover:underline">{p.name}</Link>
                      <p className="text-xs text-[#A7C4DC]">{p.reference} · {dayText(p.start)} → {dayText(p.due)}</p>
                      <p className="text-xs text-[#A7C4DC]">{taskPercent === null ? "Task completion not available" : p.completed + "/" + p.tasks + " tasks · " + taskPercent + "%"}
                        {" · "}<span className={health === "Overdue" ? "text-rose-300" : health === "On hold" || health === "Due soon" || health === "Check dates" ? "text-amber-200" : "text-[#A7C4DC]"}>{health}</span></p>
                      {milestones.length > 0 && <button className="mt-1 text-xs font-semibold text-[#76C7FF] hover:underline focus-visible:outline-2 focus-visible:outline-[#9BD6F2]" type="button" aria-expanded={opened}
                        onClick={() => toggle(p.id)}>{opened ? "Hide" : "Show"} {count} dated milestone{count === 1 ? "" : "s"}</button>}
                    </th>
                    <td className="p-0 align-middle bg-[#0B2036]"><ProjectTrack project={p} range={range} today={today} /></td>
                  </tr>
                  {opened && milestones.map(m => <tr key={m.id} className="border-t border-[#294A70]/60">
                    <th scope="row" className="sticky left-0 z-30 border-r border-[#294A70] bg-[#132D49] py-2 pl-6 pr-3 text-xs font-normal text-[#C5D8E9]">
                      <span className="block break-words">{m.name}</span><span className="text-[#A7C4DC]">{dayText(m.due)} · {statusText(m.status)}</span>
                    </th><td className="p-0"><MilestoneTrack milestone={m} range={range} today={today} projectId={p.id} /></td>
                  </tr>)}
                  {opened && count > milestones.length && <tr><td colSpan={2} className="bg-[#132D49] px-3 py-2 text-xs text-amber-200">Showing {milestones.length} of {count} open dated milestones. Open the project for all milestones.</td></tr>}
                </tbody>;
              })}
            </table>
          </div>}
        <p className="mt-3 text-xs text-[#A7C4DC]">Bars use recorded start and target completion dates, not a predicted schedule. A single recorded date is a marker; missing or invalid dates are not inferred. Task completion is not physical production progress. Only open projects and open dated milestones are included.</p>
      </>}
  </section>;
}
