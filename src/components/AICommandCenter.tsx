"use client";

import { useEffect, useRef, useState } from "react";
import type { FormEvent } from "react";
import type { ActiveIntelligenceSectionId } from "@/lib/config/intelligence";
import Link from "next/link";
import { searchIndustryFoundation } from "@/lib/ai/industryFoundation";
import CommandCenterEvidencePanel from "@/components/ai/CommandCenterEvidencePanel";
import OperationalReadinessPanel from "@/components/ai/OperationalReadinessPanel";
import WorkspacePriorityBriefPanel from "@/components/ai/WorkspacePriorityBriefPanel";

type Message = {
  id: string;
  role: "user" | "assistant";
  content: string;
};
type BusinessProject = {
  id: string;
  reference_number: string | null;
  name: string;
  status: string;
  priority: string;
  target_completion_date: string | null;
};
type BusinessTask = {
  id: string;
  project_record_id: string;
  title: string;
  status: string;
  priority: string;
  due_date: string | null;
  completed_at: string | null;
};
const suggestedPrompts = [
  "Summarize my business priorities",
  "Which inventory items need attention?",
  "Find my notes about cedar elm",
  "Help me prepare a product estimate",
];

function generatePreviewResponse(prompt: string): string {
  const normalized = prompt.toLowerCase();

  if (
    /\b(inventory|stock|material|materials|lumber|slab|hardware|supplier)\b/.test(
      normalized
    )
  ) {
    return (
      "Here's how a connected OPSM assistant could approach this:\n\n" +
      "1. Review current inventory quantities and reorder levels.\n" +
      "2. Compare available materials with upcoming project needs.\n" +
      "3. Highlight shortages and prepare a proposed action list.\n\n" +
      "PREVIEW LIMITATION: Inventory records aren't connected to this prototype. " +
      "I haven't retrieved your actual stock data."
    );
  }

  if (
    /\b(project|projects|task|tasks|priority|priorities|business|overview)\b/.test(
      normalized
    )
  ) {
    return (
      "Here's how a connected OPSM assistant could help:\n\n" +
      "1. Review active projects and outstanding tasks.\n" +
      "2. Identify approaching deadlines and potential blockers.\n" +
      "3. Organize findings into a prioritized action list.\n\n" +
      "PREVIEW LIMITATION: Your saved Projects records aren't connected, " +
      "so this isn't a live business report."
    );
  }

  if (
    /\b(knowledge|notes|note|cedar elm|research|remember|information)\b/.test(
      normalized
    )
  ) {
    return (
      "Here's how a connected OPSM assistant could handle this:\n\n" +
      "1. Search your Knowledge records for relevant information.\n" +
      "2. Summarize matching notes and identify related projects.\n" +
      "3. Show the source records so you can verify the answer.\n\n" +
      "PREVIEW LIMITATION: Your Knowledge Library isn't connected, " +
      "so I haven't searched your saved notes."
    );
  }

  if (
    /\b(estimate|estimates|cost|costs|price|pricing|quote|purchase)\b/.test(
      normalized
    )
  ) {
    return (
      "Here's how an estimate workflow could operate:\n\n" +
      "1. Gather project specifications and required quantities.\n" +
      "2. Retrieve approved material costs and labor assumptions.\n" +
      "3. Prepare a draft estimate with transparent calculations.\n" +
      "4. Request your approval before saving or sending anything.\n\n" +
      "PREVIEW LIMITATION: This is an example workflow, not a live estimate. " +
      "No current costs or project specifications were retrieved."
    );
  }

  return (
    "Welcome to the OPSM AI preview.\n\n" +
    "In the connected version, you could ask questions, retrieve information " +
    "from authorized modules, compare records, and prepare recommendations.\n\n" +
    "The AI model isn't connected yet. This response is a demonstration, " +
    "not a live analysis of your business data."
  );
}

export default function AICommandCenter({
  workspaceId,
  section,
  previewEnabled = false,
  privateAllowed = false,
}: {
  workspaceId: string;
  section: ActiveIntelligenceSectionId;
  previewEnabled?: boolean;
  privateAllowed?: boolean;
}) {
  const [messages, setMessages] = useState<Message[]>([
    {
      id: "welcome",
      role: "assistant",
      content:
        "Welcome to your OPSM AI preview.\n\n" +
        "Imagine having one place to ask questions about your business, " +
        "explore information across modules, and prepare actions for your approval.\n\n" +
        "Choose a suggested prompt or type a question below to explore the interface.",
    },
  ]);

  const [draft, setDraft] = useState("");
  const [projects, setProjects] = useState<BusinessProject[]>([]);
  const [tasks, setTasks] = useState<BusinessTask[]>([]);
  const [projectsLoading, setProjectsLoading] = useState(true);
  const [projectsError, setProjectsError] = useState<string | null>(null);
const [selectedTaskMetric, setSelectedTaskMetric] = useState<
  "outstanding" | "highPriority" | "blocked" | "overdue" | null
>(null);

const taskDetailsRef = useRef<HTMLDivElement | null>(null);

useEffect(() => {
  if (selectedTaskMetric && !projectsLoading && !projectsError) {
    taskDetailsRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }
}, [selectedTaskMetric, projectsLoading, projectsError]);  const outstandingTasks = tasks.filter(
  (task) =>
    task.status !== "completed" &&
    task.status !== "cancelled"
);

const highPriorityTasks = outstandingTasks.filter(
  (task) =>
    task.priority === "high" ||
    task.priority === "urgent"
);
const urgentTasks = outstandingTasks.filter(
  (task) => task.priority === "urgent"
);
const urgentTaskInsight =
  urgentTasks.length === 0
    ? "No urgent outstanding tasks currently require attention."
    : urgentTasks.length === 1
      ? "1 urgent task requires attention."
      : `${urgentTasks.length} urgent tasks require attention.`;
const blockedTasks = outstandingTasks.filter(
  (task) => task.status === "blocked"
);
const blockedTaskInsight =
  blockedTasks.length === 0
    ? "No blocked tasks currently require attention."
    : blockedTasks.length === 1
      ? "1 task is currently blocked and may require intervention."
      : `${blockedTasks.length} tasks are currently blocked and may require intervention.`;
const overdueTasks = outstandingTasks.filter((task) => {
  if (!task.due_date) return false;

  const dueDate = new Date(task.due_date);

  if (Number.isNaN(dueDate.getTime())) return false;

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  return dueDate < today;
});
const overdueTaskInsight =

  overdueTasks.length === 0
    ? "No overdue outstanding tasks currently require attention."
    : overdueTasks.length === 1
      ? "1 task is overdue and requires attention."
      : `${overdueTasks.length} tasks are overdue and require attention.`;
   const upcomingDeadlineTasks = outstandingTasks.filter((task) => {
  if (!task.due_date) return false;

  const dueDate = new Date(task.due_date);

  if (Number.isNaN(dueDate.getTime())) return false;

  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const sevenDaysFromToday = new Date(today);
  sevenDaysFromToday.setDate(today.getDate() + 7);

  return dueDate >= today && dueDate < sevenDaysFromToday;
});
const upcomingDeadlineInsight =
  upcomingDeadlineTasks.length === 0
    ? "No outstanding tasks have deadlines approaching within the next 7 days."
    : upcomingDeadlineTasks.length === 1
      ? "1 task has a deadline approaching within the next 7 days."
      : `${upcomingDeadlineTasks.length} tasks have deadlines approaching within the next 7 days.`;
type OperationalPriority =
  | "critical"
  | "high"
  | "upcoming"
  | "normal";

const operationalPriority: OperationalPriority =
  overdueTasks.length > 0 || blockedTasks.length > 0
    ? "critical"
    : urgentTasks.length > 0
      ? "high"
      : upcomingDeadlineTasks.length > 0
        ? "upcoming"
        : "normal";

const operationalPriorityLabel =
  operationalPriority === "critical"
    ? "Critical Attention Required"
    : operationalPriority === "high"
      ? "High Priority Attention"
      : operationalPriority === "upcoming"
        ? "Upcoming Deadlines"
        : "Normal Operations";

const executiveSummaryParts: string[] = [];

if (overdueTasks.length > 0) {
  executiveSummaryParts.push(
    `${overdueTasks.length} overdue ${
      overdueTasks.length === 1 ? "task" : "tasks"
    }`
  );
}

if (blockedTasks.length > 0) {
  executiveSummaryParts.push(
    `${blockedTasks.length} blocked ${
      blockedTasks.length === 1 ? "task" : "tasks"
    }`
  );
}

if (urgentTasks.length > 0) {
  executiveSummaryParts.push(
    `${urgentTasks.length} urgent ${
      urgentTasks.length === 1 ? "task" : "tasks"
    }`
  );
}

const executiveOperationalSummary =
  executiveSummaryParts.length > 0
    ? `OPSM has identified ${executiveSummaryParts.join(
        ", "
      )} requiring attention.${
        upcomingDeadlineTasks.length > 0
          ? ` Additionally, ${upcomingDeadlineTasks.length} ${
              upcomingDeadlineTasks.length === 1 ? "task has" : "tasks have"
            } a deadline within the next 7 days.`
          : ""
      }`
    : upcomingDeadlineTasks.length > 0
      ? `No urgent, blocked, or overdue tasks were identified. However, ${
          upcomingDeadlineTasks.length
        } ${
          upcomingDeadlineTasks.length === 1 ? "task has" : "tasks have"
        } a deadline within the next 7 days.`
      : "No urgent, blocked, overdue, or upcoming deadline conditions were identified in the loaded task records.";
const selectedTasks =
  selectedTaskMetric === "outstanding"
    ? outstandingTasks
    : selectedTaskMetric === "highPriority"
      ? highPriorityTasks
      : selectedTaskMetric === "blocked"
        ? blockedTasks
        : selectedTaskMetric === "overdue"
          ? overdueTasks
          : [];
const loadBusinessContext = section === "evidence" || section === "operations";
useEffect(() => {
  if (!loadBusinessContext) return;
  const controller = new AbortController();

  async function loadProjects() {
setProjects([]);
setTasks([]);
setProjectsLoading(true);
setProjectsError(null);
    try {
      const response = await fetch(
        `/api/ai/business-context?workspaceId=${encodeURIComponent(workspaceId)}`,
        {
          signal: controller.signal,
          cache: "no-store",
        }
      );

      if (!response.ok) {
        throw new Error("Unable to retrieve project information.");
      }

      const data: unknown = await response.json();

if (
  !data ||
  typeof data !== "object" ||
  !("projects" in data) ||
  !Array.isArray(data.projects) ||
  !("tasks" in data) ||
  !Array.isArray(data.tasks)
) {
  throw new Error("Invalid business information received.");
}

if (!controller.signal.aborted) {
  setProjects(data.projects as BusinessProject[]);
  setTasks(data.tasks as BusinessTask[]);
}    } catch (error) {
      if (!controller.signal.aborted) {
        setProjectsError(
          error instanceof Error
            ? error.message
            : "Unable to load projects."
        );
      }
    } finally {
      if (!controller.signal.aborted) {
        setProjectsLoading(false);
      }
    }
  }

  void loadProjects();

  return () => {
    controller.abort();
  };
}, [workspaceId, loadBusinessContext]);

  function sendPrompt(value: string) {
    const text = value.trim();

    if (!text) {
      return;
    }

    const userMessage: Message = {
      id: crypto.randomUUID(),
      role: "user",
      content: text,
    };

    const assistantMessage: Message = {
      id: crypto.randomUUID(),
      role: "assistant",
      content: buildPreviewWithIndustryReferences(text),
    };

    setMessages((current) => [
      ...current,
      userMessage,
      assistantMessage,
    ]);

    setDraft("");
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    sendPrompt(draft);
  }

  const moduleContext = (
    <section className="rounded-2xl border border-[#28577A] bg-[#0B2036] p-4 shadow-[inset_0_0_18px_rgba(56,189,248,0.04)]">
              <h3 className="text-sm font-semibold text-[#E8F2FF]">
                Module context
              </h3>

              <p className="mt-1 text-xs leading-5 text-[#6B7C8F]">
                Project and task context is retrieved through the existing authorized
                read interface. Other listed modules are not connected to this conversation preview.
              </p>

              <div className="mt-4 space-y-3">
{[
  [
    "Projects",
    "Work and tasks",
    projectsLoading
      ? "Loading..."
      : projectsError
        ? "Unavailable"
        : `${projects.length} loaded`,
  ],
  [
    "Knowledge",
    "Notes and reference material",
    "Not connected",
  ],
  [
    "Inventory",
    "Stock and materials",
    "Not connected",
  ],
].map(([name, description, status]) => (                  <div
                    key={name}
                    className="flex items-center justify-between gap-3"
                  >
                    <div>
                      <p className="text-sm font-medium text-[#E8F2FF]">
                        {name}
                      </p>

                      <p className="mt-0.5 text-xs text-[#91ACC5]">
                        {description}
                      </p>
                    </div>

<span
  className={`whitespace-nowrap rounded-full border px-2 py-1 text-[10px] ${
    name === "Projects" && !projectsLoading && !projectsError
      ? "border-[#38BDF8]/40 bg-[#123D63] text-[#70D6FF]"
      : "border-[#28577A] text-[#91ACC5]"
  }`}
>
  {status}
</span>                  </div>
                ))}
              </div>
            </section>
  );

  const liveBusinessOverview = (
    <section className="rounded-2xl border border-[#28577A] bg-[#0B2036] p-4">

{/* Live Business Overview Header */}
<div className="flex flex-wrap items-center justify-between gap-3">
  <h3 className="text-sm font-semibold text-[#E8F2FF]">
    Live Business Overview
  </h3>

  <span className="shrink-0 rounded-full border border-[#38BDF8]/40 bg-[#123D63] px-2 py-1 text-[10px] font-semibold text-[#70D6FF]">
    LIVE DATA
  </span>
</div>

{/* Live Task Metrics */}
<div className="mt-5 grid grid-cols-2 gap-3">
{[
  {
    key: "outstanding",
    label: "Outstanding",
    value: outstandingTasks.length,
  },
  {
    key: "highPriority",
    label: "High Priority",
    value: highPriorityTasks.length,
  },
  {
    key: "blocked",
    label: "Blocked",
    value: blockedTasks.length,
  },
  {
    key: "overdue",
    label: "Overdue",
    value: overdueTasks.length,
  },
].map((metric) => (
<button
  key={metric.key}
  type="button"
  disabled={projectsLoading || Boolean(projectsError)}
  aria-pressed={selectedTaskMetric === metric.key}
  onClick={() =>
    setSelectedTaskMetric((current) =>
      current === metric.key
        ? null
        : (metric.key as
            | "outstanding"
            | "highPriority"
            | "blocked"
            | "overdue")
    )
  }
  className={`min-w-0 rounded-xl border p-3 text-left transition-all duration-200 disabled:cursor-not-allowed disabled:opacity-60 ${
    selectedTaskMetric === metric.key
      ? "border-[#38BDF8] bg-[#123D63] shadow-[0_0_16px_rgba(56,189,248,0.15)]"
      : "border-[#28577A] bg-[#08182B] hover:border-[#38BDF8]/60 hover:bg-[#102B46]"
  }`}
>
      <p className="text-xs leading-5 text-[#91ACC5]">
        {metric.label}
      </p>

      <p className="mt-2 text-2xl font-semibold text-[#70D6FF]">
        {projectsLoading || projectsError ? "—" : metric.value}
      </p>
    </button>
  ))}
</div>
{/* Interactive Task Details */}
{selectedTaskMetric && !projectsLoading && !projectsError && (
  <div ref={taskDetailsRef} className="mt-4 scroll-mt-8 rounded-xl border border-[#28577A] bg-[#08182B] p-3">

    <div className="flex flex-wrap items-center justify-between gap-2">
      <h4 className="text-sm font-semibold text-[#E8F2FF]">
        {selectedTaskMetric === "highPriority"
          ? "High Priority Tasks"
          : selectedTaskMetric === "outstanding"
            ? "Outstanding Tasks"
            : selectedTaskMetric === "blocked"
              ? "Blocked Tasks"
              : "Overdue Tasks"}
      </h4>

      <span className="rounded-full border border-[#38BDF8]/30 bg-[#123D63] px-2 py-1 text-[10px] text-[#70D6FF]">
        {selectedTasks.length} tasks
      </span>
    </div>

    {selectedTasks.length === 0 ? (
      <p className="mt-3 text-xs text-[#91ACC5]">
        No tasks currently match this category.
      </p>
    ) : (
      <div className="mt-3 max-h-80 space-y-2 overflow-y-auto">
        {selectedTasks.map((task) => {
          const project = projects.find(
            (item) => item.id === task.project_record_id
          );

          return (
            <div
              key={task.id}
              className="rounded-lg border border-[#28577A] bg-[#102B46] p-3"
            >
              <p className="break-words text-sm font-medium text-[#E8F2FF]">
                {task.title}
              </p>

              <p className="mt-1 text-xs text-[#91ACC5]">
                Project: {project?.name ?? "Project unavailable"}
              </p>

              <div className="mt-2 flex flex-wrap gap-2">
                <span className="rounded-full border border-[#28577A] px-2 py-1 text-[10px] text-[#91ACC5]">
                  {task.status.replaceAll("_", " ")}
                </span>

                <span className="rounded-full border border-[#38BDF8]/30 bg-[#123D63] px-2 py-1 text-[10px] text-[#70D6FF]">
                  {task.priority}
                </span>
              </div>

              {task.due_date && (
                <p className="mt-2 text-xs text-[#91ACC5]">
                  Due:{" "}
                  {new Date(task.due_date).toLocaleDateString()}
                </p>
              )}
              {project && (
                <Link
                  href={`/projects/${encodeURIComponent(project.id)}?tab=tasks&taskId=${encodeURIComponent(task.id)}`}
                  className="mt-3 inline-flex rounded-lg border border-[#38BDF8]/40 bg-[#123D63] px-3 py-2 text-xs font-semibold text-[#70D6FF] hover:border-[#38BDF8] hover:bg-[#164B75]"
                >
                  Open Task →
                </Link>
              )}
            </div>
          );
        })}
      </div>
    )}
  </div>
)}
  <p className="mt-2 text-xs leading-5 text-[#91ACC5]">
    Current project information retrieved from your OPSM database.
  </p>

  {projectsLoading ? (
    <p className="mt-4 text-sm text-[#91ACC5]">
      Loading projects...
    </p>
  ) : projectsError ? (
    <p className="mt-4 text-sm text-red-300">
      {projectsError}
    </p>
  ) : projects.length === 0 ? (
    <p className="mt-4 text-sm text-[#91ACC5]">
      No projects found in this workspace.
    </p>
  ) : (
    <div className="mt-4 max-h-72 space-y-3 overflow-y-auto">
      {projects.map((project) => (
        <div
          key={project.id}
          className="rounded-xl border border-[#28577A] bg-[#102B46] p-3"
        >
          <p className="text-sm font-semibold text-[#E8F2FF]">
            {project.name}
          </p>

          <div className="mt-2 flex flex-wrap gap-2">
            <span className="rounded-full border border-[#28577A] px-2 py-1 text-[10px] text-[#91ACC5]">
              Status: {project.status.replaceAll("_", " ")}
            </span>

            <span className="rounded-full border border-[#38BDF8]/30 bg-[#123D63] px-2 py-1 text-[10px] text-[#70D6FF]">
              Priority: {project.priority}
            </span>
          </div>
        </div>
      ))}
    </div>
  )}

  <p className="mt-3 text-[11px] text-[#7896B0]">
    Read-only project information. Up to 100 records are displayed.
  </p>

</section>
  );

  const operationalInsights = (
    <section className="rounded-2xl border border-[#28577A] bg-[#0B2036] p-4">

  {/* Section Header */}
  <div className="flex flex-wrap items-center justify-between gap-3">
    <h3 className="text-sm font-semibold text-[#E8F2FF]">
      Operational Insights
    </h3>

    <span className="rounded-full border border-[#38BDF8]/40 bg-[#123D63] px-2 py-1 text-[10px] font-semibold text-[#70D6FF]">
      LIVE ANALYSIS
    </span>
  </div>

  <p className="mt-2 text-xs leading-5 text-[#91ACC5]">
    Automatically identified conditions based on your business records.
  </p>
{/* Operational Priority Status */}
{!projectsLoading && !projectsError && (
  <div
    className={`mt-4 rounded-xl border p-4 ${
      operationalPriority === "critical"
        ? "border-red-500/40 bg-red-950/30"
        : operationalPriority === "high"
          ? "border-orange-500/40 bg-orange-950/30"
          : operationalPriority === "upcoming"
            ? "border-sky-500/40 bg-sky-950/30"
            : "border-emerald-500/40 bg-emerald-950/30"
    }`}
  >
    <div className="flex items-center gap-3">

      {/* Status Indicator */}
      <span
        className={`h-3 w-3 shrink-0 rounded-full ${
          operationalPriority === "critical"
            ? "bg-red-400"
            : operationalPriority === "high"
              ? "bg-orange-400"
              : operationalPriority === "upcoming"
                ? "bg-sky-400"
                : "bg-emerald-400"
        }`}
      />

      {/* Status Information */}
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-wider text-[#91ACC5]">
          Operational Status
        </p>

        <p className="mt-1 text-sm font-semibold text-[#E8F2FF]">
          {operationalPriorityLabel}
        </p>
      </div>

    </div>
  </div>
)}
  {/* Loading, Error, and Insights */}
  {projectsLoading ? (
    <p className="mt-4 text-xs text-[#91ACC5]">
      Analyzing business information...
    </p>
  ) : projectsError ? (
    <p className="mt-4 text-xs text-red-300">
      Operational insights are temporarily unavailable.
    </p>
  ) : (
    <div className="mt-4 space-y-3">

      {/* Urgent Task Insight */}
      <div className="rounded-xl border border-[#28577A] bg-[#08182B] p-3">
        <p className="text-xs font-semibold text-[#70D6FF]">
          {urgentTasks.length > 0
            ? "Attention Required — Urgent Tasks"
            : "Urgent Task Status"}
        </p>

        <p className="mt-2 text-sm leading-6 text-[#DCEAF5]">
          {urgentTaskInsight}
        </p>
      </div>

      {/* Blocked Task Insight */}
      <div className="rounded-xl border border-[#28577A] bg-[#08182B] p-3">
        <p className="text-xs font-semibold text-[#70D6FF]">
          {blockedTasks.length > 0
            ? "Attention Required — Blocked Work"
            : "Blocked Task Status"}
        </p>

        <p className="mt-2 text-sm leading-6 text-[#DCEAF5]">
          {blockedTaskInsight}
        </p>
      </div>
{/* Overdue Task Insight */}
<div className="rounded-xl border border-[#28577A] bg-[#08182B] p-3">
  <p className="text-xs font-semibold text-[#70D6FF]">
    {overdueTasks.length > 0
      ? "Attention Required — Overdue Tasks"
      : "Overdue Task Status"}
  </p>

  <p className="mt-2 text-sm leading-6 text-[#DCEAF5]">
    {overdueTaskInsight}
  </p>
  {overdueTasks.length > 0 && (
  <button
    type="button"
    onClick={() => {
      setSelectedTaskMetric("overdue");
      window.setTimeout(() => taskDetailsRef.current?.scrollIntoView({ behavior: "smooth", block: "center" }), 50);
    }}
    className="mt-3 rounded-lg border border-[#38BDF8]/40 bg-[#123D63] px-3 py-2 text-xs font-semibold text-[#70D6FF] transition-colors hover:border-[#38BDF8] hover:bg-[#164B75]"
  >
    View Overdue Tasks →
  </button>
)}
</div>
{/* Upcoming Deadline Insight */}
<div className="rounded-xl border border-[#28577A] bg-[#08182B] p-3">
  <p className="text-xs font-semibold text-[#70D6FF]">
    {upcomingDeadlineTasks.length > 0
      ? "Upcoming Deadlines — Attention Recommended"
      : "Upcoming Deadline Status"}
  </p>

  <p className="mt-2 text-sm leading-6 text-[#DCEAF5]">
    {upcomingDeadlineInsight}
  </p>
</div>
    </div>
  )}

  <p className="mt-3 text-[11px] text-[#7896B0]">
    Read-only, rule-based analysis of loaded task records.
  </p>

</section>
  );

  const executiveSummary = (
    <section className="rounded-2xl border border-[#28577A] bg-[#0B2036] p-4">

    <div className="flex flex-wrap items-center justify-between gap-3">
      <h4 className="text-sm font-semibold text-[#E8F2FF]">
        Executive Operational Summary
      </h4>

      <span className="rounded-full border border-[#38BDF8]/30 bg-[#123D63] px-2 py-1 text-[10px] font-semibold text-[#70D6FF]">
        AUTOMATED SUMMARY
      </span>
    </div>

    <p className="mt-3 text-sm leading-6 text-[#DCEAF5]">
      {projectsLoading ? "Analyzing business information…" : projectsError ? "Summary is temporarily unavailable." : executiveOperationalSummary}
    </p>

    <div className="mt-4 border-t border-[#28577A] pt-3">
      <p className="text-[11px] leading-5 text-[#7896B0]">
        Generated automatically from loaded business records using
        OPSM&apos;s operational analysis rules.
      </p>
    </div>

  </section>
  );

  const commandInterface = (
      <div className="opsm-ai-chrome overflow-hidden rounded-3xl border border-[#28577A] bg-gradient-to-br from-[#102B46] via-[#10263E] to-[#091C30] text-[#DCE6F0] shadow-[0_8px_32px_rgba(0,0,0,0.25)]">

        {/* HEADER */}
        <header className="opsm-ai-header flex flex-wrap items-start justify-between gap-5 border-b border-[#28577A] p-6 sm:p-8">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.24em] text-[#4D9995]">
              Intelligence interface
            </p>

<h2 className="mt-3 text-3xl font-semibold tracking-tight text-white">
  AI Command Center
</h2>
            <p className="mt-3 max-w-2xl text-sm leading-6 text-[#A7C4DC]">
              A conversational workspace for exploring information,
              coordinating business operations, and preparing actions
              for your approval.
            </p>
          </div>

          <span className="opsm-ai-preview-badge inline-flex items-center gap-2 rounded-full border border-[#38BDF8]/40 bg-[#123D63] px-3 py-2 text-xs font-semibold text-[#70D6FF]">
            <span className="h-2 w-2 rounded-full bg-[#65B7C3]" />
            Interactive preview
          </span>
        </header>

        {/* MAIN CONTENT */}
        <div className="grid gap-6 p-5 sm:p-8 xl:grid-cols-[minmax(0,1.7fr)_minmax(260px,0.8fr)]">

          {/* CONVERSATION */}
          <div className="min-w-0">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
<h3 className="text-sm font-semibold text-[#E8F2FF]">
  Conversation
</h3>
<span className="text-xs font-medium text-[#91ACC5]">
  Simulated responses
</span>
            </div>

<div
  aria-live="polite"
  aria-label="Conversation messages"
  className="opsm-ai-thread flex max-h-[430px] min-h-[300px] flex-col gap-4 overflow-y-auto rounded-2xl border border-[#28577A] bg-[#08182B] p-4 shadow-[inset_0_0_24px_rgba(0,0,0,0.15)] sm:p-5"
>              {messages.map((message) => (
                <div
                  key={message.id}
                  className={`flex ${
                    message.role === "user"
                      ? "justify-end"
                      : "justify-start"
                  }`}
                >
<div
  className={`max-w-[95%] rounded-2xl px-4 py-3 transition-all duration-200 sm:max-w-[88%] ${
    message.role === "user"
      ? "opsm-ai-user border border-[#38BDF8]/40 bg-[#123D63] text-[#E8F6FF] shadow-[0_4px_18px_rgba(56,189,248,0.08)]"
      : "opsm-ai-assistant border border-[#28577A] bg-[#102B46] text-[#DCEAF5] shadow-[0_4px_18px_rgba(0,0,0,0.15)]"
  }`}
>                    <p className="mb-2 text-[10px] font-semibold uppercase tracking-[0.18em]">
                      {message.role === "user"
                        ? "You"
                        : "OPSM preview"}
                    </p>

                    <p className="whitespace-pre-wrap text-sm leading-6">
                      {message.content}
                    </p>
                  </div>
                </div>
              ))}
            </div>

            {/* PROMPT INPUT */}
            <form onSubmit={handleSubmit} className="mt-4">
<label
  htmlFor="ai-prompt"
  className="mb-2 block text-sm font-medium text-[#E8F2FF]"
>
  What would you like to explore?
</label>
<textarea
  id="ai-prompt"
  rows={3}
  value={draft}
  onChange={(event) => setDraft(event.target.value)}
  placeholder="Ask about projects, inventory, knowledge, or your business..."
  className="opsm-ai-input w-full resize-y rounded-2xl border border-[#28577A] bg-[#08182B] px-4 py-3 text-sm text-[#E8F6FF] outline-none transition-all duration-200 placeholder:text-[#7896B0] focus:border-[#38BDF8] focus:ring-2 focus:ring-[#38BDF8]/20 focus:shadow-[0_0_20px_rgba(56,189,248,0.12)]"
/>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
<p className="max-w-md text-xs leading-5 text-[#91ACC5]">
  Preview only. Messages stay in this page&apos;s current
  session and aren&apos;t sent to an AI service.
</p>
<button
  type="submit"
  disabled={!draft.trim()}
  className="
    opsm-ai-send rounded-xl
    border border-[#38BDF8]/40
    bg-gradient-to-r from-[#0284C7] to-[#38BDF8]
    px-5 py-2.5
    text-sm font-semibold text-white
    shadow-[0_0_18px_rgba(56,189,248,0.2)]
    transition-all duration-200
    hover:from-[#0369A1] hover:to-[#0EA5E9]
    hover:shadow-[0_0_24px_rgba(56,189,248,0.4)]
    active:scale-[0.98]
    disabled:cursor-not-allowed
    disabled:opacity-40
    disabled:shadow-none
  "
>
  Send prompt
</button>              </div>
            </form>

          </div>

          {/* RIGHT PANEL */}
          {/* Using div instead of aside avoids global sidebar styling */}
          <div className="min-w-0 space-y-6">

            {/* SUGGESTED PROMPTS */}
            <section>
<h3 className="text-sm font-semibold text-[#E8F2FF]">
  Try a prompt
</h3>
<p className="mt-1 text-xs leading-5 text-[#91ACC5]">
  Choose a scenario to explore the interface.
</p>
              <div className="mt-3 space-y-2">
                {suggestedPrompts.map((prompt) => (
<button
  key={prompt}
  type="button"
  onClick={() => sendPrompt(prompt)}
  className="opsm-ai-suggestion group flex w-full items-center justify-between gap-3 rounded-xl border border-[#28577A] bg-[#102B46] px-4 py-3 text-left text-sm text-[#DCEAF5] transition-all duration-200 hover:-translate-y-0.5 hover:border-[#38BDF8] hover:bg-[#173B5C] hover:shadow-[0_4px_18px_rgba(56,189,248,0.12)]"
>                    <span>{prompt}</span>

                    <span className="text-[#4D9995] transition group-hover:translate-x-0.5">
                      ↗
                    </span>
                  </button>
                ))}
              </div>
            </section>

{/* DESIGN PRINCIPLE */}
<section className="opsm-ai-guidance rounded-2xl border border-[#38BDF8]/30 bg-gradient-to-br from-[#123D63] to-[#0B2036] p-4 shadow-[inset_0_0_20px_rgba(56,189,248,0.05)]">
  <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#70D6FF]">
    Design principle
  </p>

  <p className="mt-2 text-sm leading-6 text-[#DCEAF5]">
    AI prepares recommendations. You remain in control of
    business decisions and actions.
  </p>
</section>          </div>
        </div>

{/* FOOTER */}
<footer className="opsm-ai-footer border-t border-[#28577A] bg-[#08182B]/40 px-6 py-4 sm:px-8">
  <div className="flex flex-wrap items-center gap-3">
    <span
      aria-hidden="true"
      className="h-2 w-2 shrink-0 rounded-full bg-[#94A3B8]"
    />

    <p className="text-xs leading-5 text-[#91ACC5]">
      Conversation preview: prompts are simulated locally. Live, gated workflows are available in their respective Intelligence sections.
    </p>
  </div>
</footer>      </div>
  );

  // Only the selected workspace section is mounted. All existing AI panels keep
  // their own authorization, policy, approval and request behavior.
  return (
    <section id="assistant" className="scroll-mt-8 opsm-ai-obsidian min-w-0 space-y-4">
      {section === "command" && commandInterface}
      {section === "evidence" && (
        <>
          {moduleContext}
          {previewEnabled ? (
            <CommandCenterEvidencePanel workspaceId={workspaceId} privateAllowed={privateAllowed} />
          ) : (
            <p role="status" className="rounded-xl border border-[#505760] bg-[#15171B] p-4 text-sm text-[#C1CBD6]">
              The isolated evidence preview is not enabled for this environment. Workspace context remains subject to its existing access checks.
            </p>
          )}
        </>
      )}
      {section === "briefs" && (
        <WorkspacePriorityBriefPanel key={"priority-brief:" + workspaceId} workspaceId={workspaceId} />
      )}
      {section === "operations" && (
        <>
          <div className="grid min-w-0 gap-4 xl:grid-cols-2">
            {liveBusinessOverview}
            {operationalInsights}
          </div>
          {executiveSummary}
          <OperationalReadinessPanel key={workspaceId} workspaceId={workspaceId} />
        </>
      )}
    </section>
  );
}

function buildPreviewWithIndustryReferences(prompt: string): string {
  const preview = generatePreviewResponse(prompt);
  const matches = searchIndustryFoundation(prompt, { limit: 2 });

  if (matches.length === 0) {
    return preview;
  }

  const references = matches.map((entry) => {
    const sourceNames = entry.sources.map((source) => source.publisher).join(", ");
    return "• " + entry.title + (sourceNames ? " (" + sourceNames + ")" : "") + "\n  " + entry.summary;
  });

  return preview + "\n\nBUILT-IN INDUSTRY FOUNDATION MATCHES\n" + references.join("\n\n") + "\n\nThese are retrieved reference topics. The AI model is not connected, so this preview has not applied them to live business records.";
}