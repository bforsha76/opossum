"use client";

import ProductionSummary from "./ProductionSummary";
import type { ProductionRow } from "@/lib/estimates/production";
import Link from "next/link";
import AwardChanges from "./AwardChanges";
import { useEffect, useState } from "react";

type Award = {
  components?: ProductionRow[];
  estimateId: string;
  projectId: string;
  projectName: string;
  projectReference?: string;
  revision: string;
  reference: string;
  title: string;
  price: string;
};

const panel = "space-y-3 rounded-xl border border-[#355979] bg-[#10263E] p-4 text-sm";
const control = "rounded-lg border border-[#416D91] bg-[#0B2036] px-3 py-2 text-white disabled:opacity-50";
const endpoint = "/api/estimates/awards";

function useAwards(workspaceId: string, target: "estimateId" | "projectId", id: string) {
  const [awards, setAwards] = useState<Award[] | null>(null);
  const [error, setError] = useState("");
  const [canCreateProject, setCanCreateProject] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ workspaceId, [target]: id });

    async function load() {
      try {
        const response = await fetch(endpoint + "?" + query, { signal: controller.signal, cache: "no-store" });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not load estimate awards.");
        if (!controller.signal.aborted) {
          setAwards(result.awards);
          setCanCreateProject(result.canCreateProject === true);
        }
      } catch (problem) {
        if (!controller.signal.aborted) setError(problem instanceof Error ? problem.message : "Could not load estimate awards.");
      }
    }

    void load();
    return () => controller.abort();
  }, [workspaceId, target, id, attempt]);

  const retry = () => { setError(""); setAttempt(count => count + 1); };
  return { awards, error, retry, canCreateProject };
}

export function RecordEstimateAward({
  workspaceId, estimateId, revision, price, currentProjectId, revisionProjectId, canManage, projects,
  plannedProjectTitle, plannedProjectReference,
}: {
  workspaceId: string;
  estimateId: string;
  revision: string;
  price: string;
  plannedProjectTitle?: string;
  plannedProjectReference?: string | null;
  currentProjectId: string | null;
  revisionProjectId: string | null;
  canManage: boolean;
  projects: { id: string; name: string; reference_number: string }[];
}) {
  const { awards, error, retry, canCreateProject } = useAwards(workspaceId, "estimateId", estimateId);
  const [projectChoice, setProjectChoice] = useState(currentProjectId ?? revisionProjectId);
  const [confirming, setConfirming] = useState(false);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState("");
  const [saved, setSaved] = useState<Pick<Award, "projectId" | "projectName" | "projectReference" | "revision"> | null>(null);
  const awarded = saved ?? awards?.[0];
  const options = projects.filter(project =>
    (!currentProjectId || project.id === currentProjectId) && (!revisionProjectId || project.id === revisionProjectId)
  );
  const canStartProject = canCreateProject && !currentProjectId && !revisionProjectId;
  const choice = projectChoice ?? (canStartProject ? "new" : "");
  const creatingProject = canStartProject && choice === "new";
  const project = options.find(option => option.id === choice);

  async function record() {
    if ((!project && !creatingProject) || saving) return;
    setSaving(true);
    setProblem("");
    try {
      const response = await fetch(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          workspaceId, estimateId, revision,
          ...(creatingProject ? { createProject: true } : { projectId: project?.id }),
        }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not record the estimate award.");
      setSaved(result.award);
    } catch (failure) {
      setProblem(failure instanceof Error ? failure.message : "Could not record the estimate award.");
    } finally {
      setSaving(false);
    }
  }

  if (error) return <div className={panel}><p role="alert">{error}</p><button type="button" className={control} onClick={retry}>Retry</button></div>;
  if (awarded) {
    return (
      <div className={panel}>
        <p role="status" className="font-semibold text-[#91E1BB]">Awarded revision {awarded.revision}</p>
        {canManage&&<AwardChanges key={estimateId} workspaceId={workspaceId} estimateId={estimateId}/>}
        <Link href={`/projects/${awarded.projectId}`} className="text-[#93C5FD] underline">{[awarded.projectReference, awarded.projectName].filter(Boolean).join(" · ")}</Link>
      </div>
    );
  }
  if (!awards) return <p role="status">Checking award status…</p>;
  if (!canManage) return null;

  return (
    <div className={panel}>
      <h4 className="font-semibold">Record customer acceptance</h4>
      <p className="text-[#A7C4DC]">Confirm the customer accepted revision {revision} at {price}. Stock reservation is a separate action.</p>
      {!options.length && !canStartProject && (
        <p>Choose an active project or ask a workspace owner or admin to create one from this award.</p>
      )}
      {(options.length > 0 || canStartProject) && !confirming && (
        <div className="flex flex-wrap items-end gap-2">
          <label className="grid gap-1">Project
            <select className={control} value={choice} onChange={event => setProjectChoice(event.target.value)}>
              {canStartProject ? <option value="new">Create project in Planning</option> : <option value="">Choose a project</option>}
              {options.map(option => <option key={option.id} value={option.id}>{option.reference_number} · {option.name}</option>)}
            </select>
          </label>
          <button type="button" className={control} disabled={!project && !creatingProject} onClick={() => setConfirming(true)}>Review award</button>
        </div>
      )}
      {confirming && (project || creatingProject) && (
        <>
          {creatingProject
            ? <p>Create <strong>{[plannedProjectReference, plannedProjectTitle].filter(Boolean).join(" · ") || "a project"}</strong> in Planning using revision {revision}&apos;s scope notes and accepted value of {price}?</p>
            : <p>Save revision {revision} at {price} as the accepted baseline for <strong>{project?.name}</strong>?</p>}
          <div className="flex flex-wrap gap-2">
            <button type="button" className={control} disabled={saving} onClick={() => void record()}>{saving ? "Recording…" : creatingProject ? "Confirm award and create project" : "Confirm award"}</button>
            <button type="button" className={control} disabled={saving} onClick={() => setConfirming(false)}>Back</button>
          </div>
        </>
      )}
      {problem && <p role="alert" className="text-rose-200">{problem}</p>}
    </div>
  );
}

const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });

export function ProjectEstimateAwards({ workspaceId, projectId }: { workspaceId: string; projectId: string }) {
  const { awards, error, retry } = useAwards(workspaceId, "projectId", projectId);
  return (
    <section className={panel}>
      <h3 className="font-semibold">Awarded estimates</h3>
      {error && <><p role="alert">{error}</p><button type="button" className={control} onClick={retry}>Retry</button></>}
      {!error && !awards && <p role="status">Loading awarded estimates…</p>}
      {awards?.length === 0 && <p className="text-[#A7C4DC]">No accepted revisions recorded.</p>}
      {!!awards?.length && (
        <ul className="space-y-2">
          {awards.map(award => (
            <li key={award.estimateId}>
              <span className="font-semibold">{award.reference} · {award.title}</span>
              <span className="ml-2 text-[#A7C4DC]">Revision {award.revision} · {dollars.format(Number(award.price))}</span>
              <ProductionSummary rows={award.components ?? []} />
              <AwardChanges key={award.estimateId} workspaceId={workspaceId} estimateId={award.estimateId}/>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

// OPOSSUM post-award materials 065
