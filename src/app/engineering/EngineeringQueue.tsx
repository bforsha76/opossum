"use client";

import { useState } from "react";
import Link from "next/link";
import DrawingRegister from "@/components/engineering/DrawingRegister";
import ComponentRegister from "@/components/engineering/ComponentRegister";
import EngineeringRoutes from "@/components/projects/EngineeringRoutes";
import { projectCadMetadataCsv } from "@/lib/engineering/projectCadMetadata";

export type EngineeringJob = {
  id: string;
  reference: string | null;
  name: string;
  remaining: string | null;
  done: number;
  total: number;
};

const action = "inline-flex rounded-lg border border-[#426584] px-3 py-2 text-sm font-semibold text-[#A5D8FF] hover:bg-[#234564]";

export default function EngineeringQueue({
  jobs, workspaceId, workspaceName, canEdit,
}: {
  jobs: EngineeringJob[];
  workspaceId: string;
  workspaceName: string;
  canEdit: boolean;
}) {
  const [filter, setFilter] = useState("");
  const visible = jobs.filter(job =>
    (job.name + " " + (job.reference ?? "")).toLowerCase().includes(filter.trim().toLowerCase())
  );
  function download(job: EngineeringJob) {
    const csv = projectCadMetadataCsv({
      workspaceName, projectReference: job.reference, projectName: job.name,
    });
    const blob = new Blob(["\uFEFF", csv], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = "OPSM-project-" + job.id + ".csv";
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <section aria-labelledby="engineering-queue" className="space-y-4 rounded-xl border border-[#294A70] bg-[#0C2036] p-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 id="engineering-queue" className="text-xl font-semibold">Engineering work queue</h2>
          <p className="mt-1 text-sm text-[#A9C3D9]">{jobs.length} active {jobs.length === 1 ? "project" : "projects"} in Design/Engineering</p>
        </div>
        <label className="text-sm text-[#C8DDEE]">
          Search projects
          <input value={filter} onChange={e => setFilter(e.target.value)} placeholder="Name or project number" className="ml-2 rounded-lg border border-[#426584] bg-[#08182B] px-3 py-2 text-[#E8F2FF]" />
        </label>
      </div>
      {visible.length === 0 && (
        <p className="rounded-lg border border-[#34516D] p-4 text-sm text-[#BDD1E5]">
          {jobs.length ? "No projects match your search." : "Projects appear here when they enter Design/Engineering on the Projects board."}
        </p>
      )}
      <div className="grid gap-3 lg:grid-cols-2">
        {visible.map(job => (
          <article key={job.id} className="min-w-0 space-y-3 rounded-xl border border-[#34516D] bg-[#102942] p-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-xs text-[#A9C3D9]">{job.reference || "No project number"}</p>
              <span className="text-sm font-medium text-[#A9DFC9]">{job.total ? job.done + " / " + job.total + " design tasks" : "No engineering checklist"}</span>
            </div>
            <h3 className="break-words text-lg font-semibold">{job.name}</h3>
            {job.total > 0 && (
              <>
                <progress className="h-2 w-full accent-[#7DD3FC]" aria-label="Engineering checklist completion" max={job.total} value={job.done} />
                <p className="text-sm text-[#C2D8EC]">{job.remaining ? "Next incomplete task: " + job.remaining : "Engineering checklist complete"}</p>
              </>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <Link href={"/projects/" + job.id} className={action}>Open project</Link>
              {canEdit && <EngineeringRoutes key={workspaceId + ":" + job.id} workspaceId={workspaceId} projectId={job.id} />}
              <div className="flex flex-wrap items-center gap-2">
    <DrawingRegister key={workspaceId + ":" + job.id} workspaceId={workspaceId} projectId={job.id} projectName={job.name} />
    <ComponentRegister key={"component:" + workspaceId + ":" + job.id} workspaceId={workspaceId} projectId={job.id} projectName={job.name} />
</div>
              <button type="button" onClick={() => download(job)} className={action}>Export CAD metadata CSV</button>
            </div>
          </article>
        ))}
      </div>
    </section>
  );
}
