"use client";

import { useEffect, useState } from "react";
import type { ProjectReadiness } from "@/lib/projects/readiness";

type Props = { workspaceId: string; projectId: string; openTask: (id: string) => void };
type Snapshot = { data?: ProjectReadiness; error?: string };
const labels: Record<ProjectReadiness["state"], string> = {
  production_closed: "Production closed", historical: "Historical project",
  completed_workflow: "Workflow complete", on_hold: "On hold", legacy: "Legacy workflow",
  review_workflow: "Workflow needs review", released: "Released to Maker",
  changes_pending: "Change acknowledgments pending", planning: "Planning",
  design: "Design and engineering", purchasing: "Purchasing", awaiting_receipt: "Awaiting receipt",
  review: "Handoff review", blocked_task: "Blocked task",
};
const button = "rounded-lg border border-[#416785] px-3 py-2 text-sm font-semibold text-[#A7D8FF] hover:bg-[#1B3856]";

export default function ProjectReadinessPanel({ workspaceId, projectId, openTask }: Props) {
  const [snapshot, setSnapshot] = useState<Snapshot>({});
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let current: AbortController | undefined;
    async function refresh() {
      current?.abort();
      const controller = new AbortController();
      current = controller;
      setSnapshot({});
      try {
        const params = new URLSearchParams({ workspaceId, projectId });
        const response = await fetch("/api/projects/readiness?" + params, {
          credentials: "same-origin", cache: "no-store", signal: controller.signal,
        });
        if (!response.ok) {
          if (!controller.signal.aborted) setSnapshot({ error: [401, 403, 404].includes(response.status)
            ? "Project access changed. Reopen the project in your selected workspace."
            : "Unable to refresh readiness. Try again." });
          return;
        }
        const result = await response.json();
        const data: ProjectReadiness = result?.readiness;
        if (result?.workspaceId !== workspaceId || data?.projectId !== projectId ||
            data.advisory !== true || !Object.hasOwn(labels, data.state) ||
            !data.evidence?.checklist || typeof data.nextAction?.label !== "string") throw Error();
        if (!controller.signal.aborted) setSnapshot({ data });
      } catch {
        if (!controller.signal.aborted) setSnapshot({ error: "Readiness unavailable. Refresh to retry." });
      }
    }
    const timer = window.setTimeout(refresh, 0);
    window.addEventListener("focus", refresh);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", refresh);
      current?.abort();
    };
  }, [workspaceId, projectId, revision]);

  const { data, error } = snapshot;
  const action = data?.nextAction;
  const task = action?.task;
  const evidence = data?.evidence;
  const historical = data && ["production_closed", "historical", "completed_workflow"].includes(data.state);
  const warning = data && ["review_workflow", "legacy", "on_hold", "blocked_task", "changes_pending"].includes(data.state);
  const destinations = {
    materials: ["/projects/" + projectId + "/materials", "Open project materials"],
    maker: ["/maker?projectId=" + projectId, "Open project in Maker"],
    board: ["/projects", "Open Project Kanban"],
    vendors: ["/suppliers", "Open Vendors"],
  };
  const link = action?.target && Object.hasOwn(destinations, action.target)
    ? destinations[action.target as keyof typeof destinations] : null;

  return <section aria-label="Project readiness" className="rounded-xl border border-[#335573] bg-[#0C2036] p-5">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h3 className="text-sm font-semibold text-[#A9C5DF]">Project readiness</h3>
      <button type="button" className={button} disabled={!data && !error}
        onClick={() => setRevision(v => v + 1)}>Refresh readiness</button>
    </div>
    <div role="status" aria-live="polite">
      {!data && <p className="mt-2 text-sm text-[#C8D9EB]">{error ?? "Checking project readiness…"}</p>}
      {data && evidence && action && <>
        <p className={"mt-1 text-xl font-semibold " + (warning ? "text-[#FCD34D]" : "text-[#E8F2FF]")}>{labels[data.state]}</p>
        {!historical && <p className="mt-2 text-[#D5E6F7]">{action.label}</p>}
        <div className="mt-3 flex flex-wrap gap-x-5 gap-y-2 text-sm text-[#B5CEE3]">
          {evidence.checklist.total > 0 && <span>Checklist {evidence.checklist.completed}/{evidence.checklist.total}</span>}
          <span>Awarded estimates {evidence.awardedEstimates}</span>
          {!historical && <>
            <span>Draft orders {evidence.draftPurchaseOrders}</span>
            <span>Awaiting receipt {evidence.awaitingReceiptOrders}</span>
            {evidence.blockedAdditionalTasks > 0 && <span>Other blocked tasks {evidence.blockedAdditionalTasks}</span>}
            {!!evidence.pendingChangeHandoffs && <span>Pending team acknowledgments {evidence.pendingChangeHandoffs}</span>}
            {task && <span>Step {task.displayStep} · {task.assigned ? "Assigned" : "Unassigned"} · {task.dueDate ?? "No due date"}</span>}
          </>}
        </div>
      </>}
    </div>
    {data && !historical && (task || link || action?.target === "project" || !!evidence?.blockedAdditionalTasks) &&
      <div className="mt-4 flex flex-wrap gap-2">
        {task && <button type="button" className={button} onClick={() => openTask(task.id)}>View checklist task</button>}
        {!task && (action?.target === "project" || !!evidence?.blockedAdditionalTasks) &&
          <button type="button" className={button} onClick={() => openTask("")}>View project tasks</button>}
        {link && <a className={button} href={link[0]} target="_blank" rel="noopener noreferrer">{link[1]} ↗</a>}
      </div>}
  </section>;
}
