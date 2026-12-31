import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";

import ModuleIcon from "@/components/ui/ModuleIcon";
import AICommandCenter from "@/components/AICommandCenter";
import { commandCenterPreviewEnabled } from "@/lib/ai/orchestration/commandCenter/gate";
import { requireCurrentWorkspace } from "@/lib/authorization/currentWorkspace";
import { INTELLIGENCE_MODULE } from "@/lib/config/modules";
import { INTELLIGENCE_SECTIONS, intelligenceSectionQuery, selectIntelligenceSection } from "@/lib/config/intelligence";

export const metadata: Metadata = {
  title: "OPSM Intelligence",
  description: "The cross-module AI orchestration workspace.",
};

type PageProps = {
  searchParams: Promise<{ section?: string | string[] }>;
};

const panel = "rounded-2xl border border-[#3D434B] bg-gradient-to-br from-[#1A1D21] to-[#111317] p-5 shadow-[0_8px_25px_rgba(0,0,0,0.25)] sm:p-6";


async function ProtectedIntelligence({ searchParams }: PageProps) {
  // The original server-side authorization, environment gate and role check
  // are preserved. A workspace/user key isolates client state across sessions.
  const access = await requireCurrentWorkspace();
  const selected = selectIntelligenceSection((await searchParams).section);

  return (
    <main className="min-h-screen min-w-0 bg-[#08090B] text-[#F4F5F6]">
      <div className="mx-auto max-w-[1600px] space-y-5 px-4 py-6 sm:px-8 xl:px-10">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-[#A4ADB8]">OPSM / <span className="font-semibold text-[#F4F5F6]">Intelligence</span></p>
          <span className="rounded-lg border border-[#3D434B] bg-[#111317] px-3 py-1.5 text-xs text-[#C1CBD6]">
            {access.workspaceName}
          </span>
        </div>
        <header className="relative overflow-hidden rounded-2xl border border-[#505760] bg-gradient-to-br from-[#262A30] via-[#111317] to-[#08090B] p-5 shadow-[0_10px_32px_rgba(0,0,0,0.48)] sm:p-7"
          style={{ borderLeft: "2px solid " + INTELLIGENCE_MODULE.color }}>
          <div aria-hidden="true" className="pointer-events-none absolute -left-16 -top-32 h-56 w-96 rounded-full bg-[#C1CBD6]/10 blur-3xl" />
          <div className="relative flex flex-wrap items-center justify-between gap-4">
            <div className="flex min-w-0 items-center gap-4">
              <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-xl border border-[#505760] bg-gradient-to-br from-[#353B43] to-[#15171B] text-[#C1CBD6] shadow-[0_4px_18px_rgba(0,0,0,0.35)]">
                <ModuleIcon moduleKey={INTELLIGENCE_MODULE.key} size={38} />
              </div>
              <div className="min-w-0">
                <h1 className="text-3xl font-semibold tracking-tight text-[#F4F5F6] sm:text-4xl">{INTELLIGENCE_MODULE.name}</h1>
                <p className="mt-1.5 text-sm leading-6 text-[#BCC4CE]">{INTELLIGENCE_MODULE.description}</p>
              </div>
            </div>
            <span className="inline-flex items-center gap-2 rounded-lg border border-[#505760] bg-[#15171B] px-3 py-2 text-xs font-medium text-[#C1CBD6]">
              <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-[#C1CBD6]" />
              AI workspace
            </span>
          </div>
        </header>

        <nav aria-label="Intelligence sections" className="flex flex-wrap items-end gap-x-5 gap-y-2 border-b border-[#3D434B]">
          {(["workspace", "management"] as const).map(group => (
            <div key={group} className="flex min-w-0 flex-wrap gap-1" role="group" aria-label={group === "workspace" ? "Workspace" : "Management"}>
              {INTELLIGENCE_SECTIONS.filter(section => section.group === group).map(section => (
                <Link key={section.id}
                  href={INTELLIGENCE_MODULE.href + intelligenceSectionQuery(section.id)}
                  prefetch={false}
                  aria-current={section.id === selected.id ? "page" : undefined}
                  className={"flex items-center gap-1.5 rounded-t-lg border-b-2 px-3 py-3 text-xs transition focus-visible:outline-2 focus-visible:outline-[#C1CBD6] sm:text-sm " +
                    (section.id === selected.id
                      ? "border-[#C1CBD6] bg-[#C1CBD6]/10 font-semibold text-[#F4F5F6]"
                      : "border-transparent text-[#A4ADB8] hover:bg-[#22262B] hover:text-[#F4F5F6]")}>
                  {section.label}
                  {section.group === "management" && <span aria-hidden="true" className="h-1 w-1 rounded-full bg-[#7C848F]" />}
                </Link>
              ))}
            </div>
          ))}
        </nav>

        <section aria-labelledby="intelligence-section-title" className="space-y-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 id="intelligence-section-title" className="text-2xl font-semibold tracking-tight">{selected.title}</h2>
              <p className="mt-1 text-sm leading-6 text-[#A4ADB8]">{selected.description}</p>
            </div>
            <span className="rounded-md border border-[#4A5059] bg-[#15171B] px-2.5 py-1.5 text-xs text-[#C1CBD6]">{selected.status}</span>
          </div>
          {selected.status === "Integrated" ? (
            <AICommandCenter
              key={`${access.workspaceId}:${access.userId}`}
              workspaceId={access.workspaceId}
              section={selected.id}
              previewEnabled={commandCenterPreviewEnabled(process.env)}
              privateAllowed={access.role === "owner" || access.role === "admin"}
            />
          ) : (
            <div className="grid gap-4 xl:grid-cols-[minmax(0,1.65fr)_minmax(250px,0.85fr)]">
              <article className={panel}>
                <h3 className="text-base font-semibold text-[#F4F5F6]">Interface planned</h3>
                <p className="mt-3 max-w-2xl text-sm leading-6 text-[#BCC4CE]">{selected.detail}</p>
                <p className="mt-5 rounded-lg border border-[#3D434B] bg-[#08090B] p-3 text-xs leading-5 text-[#A4ADB8]">No live controls, credentials, metrics or execution are connected in this section yet.</p>
              </article>
              <section aria-label="Module access boundaries" className={panel}>
                <h3 className="text-sm font-semibold">Workspace access</h3>
                <p className="mt-3 text-sm leading-6 text-[#BCC4CE]">Existing AI feature gates, workspace permissions and independent approval requirements remain unchanged.</p>
              </section>
            </div>
          )}
        </section>
      </div>
    </main>
  );
}

export default function IntelligencePage(props: PageProps) {
  return (
    <Suspense fallback={
      <main className="flex min-h-screen items-center justify-center bg-[#08090B] p-6 text-[#C1CBD6]">
        <p role="status" className="text-sm">Loading OPSM Intelligence…</p>
      </main>
    }>
      <ProtectedIntelligence {...props} />
    </Suspense>
  );
}
