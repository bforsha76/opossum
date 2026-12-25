import "server-only";
import type { PoolClient } from "pg";

// Derived coordination data only. Existing workflow operations own all writes.
export const storedChecklistOrder = [1, 2, 3, 4, 5, 6, 7, 9, 8, 10, 11] as const;
type StoredStep = typeof storedChecklistOrder[number];
type ChecklistTask = {
  id: string;
  step: number;
  status: string;
  dueDate: string | null;
  assigned: boolean;
};
export type ReadinessEvidence = {
  projectId: string;
  reference: string;
  status: string;
  stage: string;
  released: boolean;
  reviewed: boolean;
  closed: boolean;
  awards: number;
  tasks: ChecklistTask[];
  blockedTasks: number;
  drafts: number;
  awaiting: number;
  pendingHandoffs: number | null;
};
type ReadinessState = "production_closed" | "historical" | "on_hold" |
  "completed_workflow" | "legacy" | "review_workflow" | "released" |
  "changes_pending" | "planning" | "design" | "purchasing" |
  "awaiting_receipt" | "review" | "blocked_task";
type ActionTarget = "project" | "tasks" | "materials" | "board" | "vendors" | "maker";
type NextAction = {
  label: string;
  target: ActionTarget | null;
  task: { id: string; storedStep: number; displayStep: number; status: string; dueDate: string | null; assigned: boolean } | null;
};
const labels: Record<StoredStep, string> = {
  1: "Review scope and handoff to Engineering",
  2: "Create submittal drawing",
  3: "Review drawing",
  4: "Submit to customer",
  5: "Revise/resubmit or confirm no revision",
  6: "Confirm approval",
  7: "Production documents / programming",
  9: "Match materials",
  8: "Purchase materials",
  10: "Confirm materials ready for Review",
  11: "Release to Maker",
};
function expectedStage(step: number) {
  return step === 1 ? "planning" : step === 8 || step === 10 ? "execution" :
    step === 11 ? "review" : "design";
}
function actionTarget(step: number): ActionTarget {
  return step === 9 ? "materials" : step === 8 || step >= 10 ? "board" : "tasks";
}
function decision(state: ReadinessState, label: string, target: ActionTarget | null, task?: ChecklistTask) {
  const nextAction: NextAction = {
    label, target,
    task: task ? {
      id: task.id, storedStep: task.step,
      displayStep: storedChecklistOrder.indexOf(task.step as StoredStep) + 1,
      status: task.status, dueDate: task.dueDate, assigned: task.assigned,
    } : null,
  };
  return { state, nextAction };
}

export function deriveReadiness(row: ReadinessEvidence) {
  const inspect = (reason: string) => decision("review_workflow", reason, "board");
  if (row.closed) return decision("production_closed", "Production closeout recorded", null);
  if (row.status === "completed" || row.status === "cancelled")
    return decision("historical", "Historical project; no coordination action", null);
  if (row.status === "on_hold")
    return decision("on_hold", "Review hold with project owner", "project");
  if (row.stage === "completed")
    return decision("completed_workflow", "Review existing project status if correction is needed", "project");
  if (row.tasks.length === 0)
    return row.released ? decision("legacy", "Review Maker; historical checklist unavailable", "maker") :
      decision("legacy", "Review existing project workflow; no new tasks assumed", "project");
  const byStep = new Map(row.tasks.map(t => [t.step, t]));
  if (row.tasks.length !== 11 || byStep.size !== 11 || storedChecklistOrder.some(s => !byStep.has(s)))
    return inspect("Incomplete checklist identity set; inspect existing board");
  const ordered = storedChecklistOrder.map(s => byStep.get(s)!);
  const index = ordered.findIndex(t => t.status !== "completed");
  const next = ordered[index];
  if (row.released) {
    if (next) return inspect("Release exists with unfinished checklist; inspect history");
    return (row.pendingHandoffs ?? 0) > 0 ?
      decision("changes_pending", "Review outstanding Purchasing/Maker change acknowledgments", "project") :
      decision("released", "Review Maker progress and existing production closeout gates", "maker");
  }
  if (!next) return inspect("Checklist complete without release evidence; inspect existing board");
  if (ordered.slice(index + 1).some(t => t.status === "completed"))
    return inspect("Later checklist step completed before prerequisite; inspect existing board");
  if (row.stage !== expectedStage(next.step))
    return inspect("Checklist and stage differ; inspect existing board");
  if (next.status === "cancelled")
    return inspect("Checklist prerequisite cancelled; inspect existing board");
  if (next.step === 11 && !row.reviewed)
    return inspect("Purchase review evidence missing; inspect existing board");
  if (next.step === 11 && (row.drafts > 0 || row.awaiting > 0))
    return inspect("Purchase state changed; recheck review before release");
  if (next.status === "blocked")
    return decision("blocked_task", "Resolve blocked checklist step: " + labels[next.step as StoredStep], "tasks", next);
  if (next.step === 10 && row.drafts > 0)
    return decision("purchasing", "Review draft purchase orders", "board", next);
  if (next.step === 10 && row.awaiting > 0)
    return decision("awaiting_receipt", "Receive outstanding orders in Vendors", "vendors", next);
  const stage = expectedStage(next.step);
  return decision(stage === "execution" ? "purchasing" : stage,
    labels[next.step as StoredStep], actionTarget(next.step), next);
}

// Single statement = consistent snapshot of current evidence. The session and
// selected workspace membership must be checked by the caller, in this same
// transaction. The query also scopes every child row by workspace + project.
const readinessSql = `
SELECT p.record_id::text AS "projectId", p.reference_number AS reference,
 p.status, p.workflow_stage AS stage, p.board_release IS NOT NULL AS released,
 p.board_review IS NOT NULL AS reviewed,
 EXISTS(SELECT 1 FROM public.knowledge_production_closeouts x
   WHERE (x.workspace_id,x.project_id)=(p.workspace_id,p.record_id)) AS closed,
 (SELECT count(*)::int FROM public.estimate_awards a
   WHERE (a.workspace_id,a.project_id)=(p.workspace_id,p.record_id)) AS awards,
 coalesce((SELECT jsonb_agg(jsonb_build_object(
   'id',t.record_id,'step',t.board_step,'status',t.status,
   'dueDate',t.due_date::text,'assigned',t.assigned_user_id IS NOT NULL)
   ORDER BY CASE t.board_step WHEN 8 THEN 9 WHEN 9 THEN 8 ELSE t.board_step END)
   FROM public.tasks t JOIN public.opossum_records tr
     ON (tr.workspace_id,tr.id)=(t.workspace_id,t.record_id)
   WHERE (t.workspace_id,t.project_record_id)=(p.workspace_id,p.record_id)
     AND t.board_step IS NOT NULL AND tr.lifecycle_status='active'),'[]'::jsonb) AS tasks,
 (SELECT count(*)::int FROM public.tasks t JOIN public.opossum_records tr
   ON (tr.workspace_id,tr.id)=(t.workspace_id,t.record_id)
   WHERE (t.workspace_id,t.project_record_id)=(p.workspace_id,p.record_id)
     AND tr.lifecycle_status='active' AND t.board_step IS NULL
     AND t.status='blocked') AS "blockedTasks",
 (SELECT count(*)::int FROM public.purchase_orders po
   WHERE (po.workspace_id,po.project_id)=(p.workspace_id,p.record_id) AND po.status='draft') AS drafts,
 (SELECT count(*)::int FROM public.purchase_orders po
   WHERE (po.workspace_id,po.project_id)=(p.workspace_id,p.record_id) AND po.status='ordered') AS awaiting,
 CASE WHEN wm.role IN ('owner','admin','manager') THEN
   (SELECT count(*)::int FROM public.customer_change_queue ch
    WHERE (ch.workspace_id,ch.project_id)=(p.workspace_id,p.record_id) AND ch.own_note IS NULL)
 ELSE NULL END AS "pendingHandoffs"
FROM public.projects p JOIN public.opossum_records r
 ON (r.workspace_id,r.id)=(p.workspace_id,p.record_id)
JOIN public.workspace_members wm ON wm.workspace_id=p.workspace_id AND wm.user_id=$3 AND wm.status='active'
JOIN public.workspaces w ON w.id=wm.workspace_id AND w.status='active'
JOIN public.users u ON u.id=wm.user_id AND u.status='active'
WHERE p.workspace_id=$1 AND p.record_id=$2
 AND r.module_key='projects' AND r.record_type='project' AND r.lifecycle_status='active'
`;

export function projectReadiness(row: ReadinessEvidence) {
  // Explicit allowlist. No financial amounts, event payloads, notes, names,
  // raw tokens, or unrestricted change rows are serialized to the client.
  return {
    projectId: row.projectId,
    reference: row.reference,
    projectStatus: row.status,
    workflowStage: row.stage,
    advisory: true as const,
    ...deriveReadiness(row),
    evidence: {
      checklist: { completed: row.tasks.filter(t => t.status === "completed").length, total: row.tasks.length },
      awardedEstimates: row.awards,
      draftPurchaseOrders: row.drafts,
      awaitingReceiptOrders: row.awaiting,
      blockedAdditionalTasks: row.blockedTasks,
      pendingChangeHandoffs: row.pendingHandoffs,
      makerReleased: row.released,
      productionClosed: row.closed,
    },
  };
}
export type ProjectReadiness = ReturnType<typeof projectReadiness>;

export async function readProjectReadiness(client: Pick<PoolClient, "query">,
 workspaceId: string, projectId: string, userId: string): Promise<ProjectReadiness | null> {
  const { rows } = await client.query<ReadinessEvidence>(readinessSql, [workspaceId, projectId, userId]);
  return rows.length === 1 ? projectReadiness(rows[0]) : null;
}
