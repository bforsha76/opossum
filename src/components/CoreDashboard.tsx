"use client";

import { useEffect,useState } from "react";
import type { CSSProperties } from "react";
import Link from "next/link";
import ModuleIcon from "@/components/ui/ModuleIcon";
import DashboardPanels,{useDashboardPanels} from "@/components/DashboardPanels";
import CoreProjectGantt from "@/components/CoreProjectGantt";
import CoreIntelligenceQuickAccess from "@/components/CoreIntelligenceQuickAccess";
import {useCoreOperations,BusinessKpis,ActionCenter,ProjectPortfolio,BusinessCalendar,QuickActions} from "@/components/CoreOperations";
import { CORE_MODULE_ORDER, OPOSSUM_MODULES } from "@/lib/config/modules";
import type {DashboardRole} from "@/lib/dashboard/operations";

interface RecentActivityEntry {
  id:string; module_key:string|null; action:string; created_at:string;
}
type CoreDashboardProps={workspaceId:string;workspaceName:string;userId:string;role:DashboardRole;logoUrl?:string};
export default function CoreDashboard({workspaceId,workspaceName,userId,role,logoUrl}:CoreDashboardProps){
  const model=useCoreOperations(workspaceId);
  const panelLayout=useDashboardPanels(workspaceId,userId);
  const [systemHealth,setSystemHealth]=useState<"checking"|"online"|"offline">("checking");
  const [recentActivity,setRecentActivity]=useState<RecentActivityEntry[]>([]);
  const [activityLoading,setActivityLoading]=useState(true);
  const [activityError,setActivityError]=useState(false);
  useEffect(()=>{
    const controller=new AbortController();
    fetch("/api/health",{cache:"no-store",signal:controller.signal}).then(response=>{if(!controller.signal.aborted)setSystemHealth(response.ok?"online":"offline");}).catch(()=>{if(!controller.signal.aborted)setSystemHealth("offline");});
    fetch("/api/activity?limit=5&workspaceId="+encodeURIComponent(workspaceId),{cache:"no-store",signal:controller.signal}).then(async response=>{
      if(!response.ok)throw Error("Activity unavailable");
      const data=await response.json();
      if(!data.success||!Array.isArray(data.entries))throw Error("Invalid activity");
      if(!controller.signal.aborted)setRecentActivity(data.entries);
    }).catch(()=>{if(!controller.signal.aborted)setActivityError(true);}).finally(()=>{if(!controller.signal.aborted)setActivityLoading(false);});
    return ()=>controller.abort();
  },[workspaceId]);

  const systemStatus = (
    <section
  id="system-status"
  className="scroll-mt-8 rounded-2xl border border-[#28577A] bg-[#10263E] p-6 shadow-[0_8px_32px_rgba(0,0,0,0.2)]"
>
  <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
    <div>
      <h2 className="mt-2 text-2xl font-semibold text-white">
        System Status
      </h2>

      <p className="mt-2 text-sm text-[#91ACC5]">
        Current application and database connectivity.
      </p>
    </div>

    <span className="rounded-full border border-[#28577A] bg-[#0B2036] px-4 py-2 text-xs font-semibold text-[#9BD6F2]">
      OPSM CORE
    </span>
  </div>

  <div className="grid gap-4 sm:grid-cols-2">
    <div className="rounded-xl border border-[#284663] bg-[#0B2036] p-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-[#E8F2FF]">
            Application &amp; Database
          </p>

          <p className="mt-2 text-xs text-[#91ACC5]">
            Combined health-check endpoint
          </p>
        </div>

        <span
          aria-hidden="true"
          className={`h-3 w-3 shrink-0 rounded-full ${
            systemHealth === "online"
              ? "bg-[#34D399] shadow-[0_0_14px_rgba(52,211,153,0.65)]"
              : systemHealth === "offline"
                ? "bg-[#F87171] shadow-[0_0_14px_rgba(248,113,113,0.5)]"
                : "bg-[#FBBF24]"
          }`}
        />
      </div>

      <p
        aria-live="polite"
        className="mt-5 text-sm font-semibold text-[#B8D0E5]"
      >
        {systemHealth === "online"
          ? "Operational"
          : systemHealth === "offline"
            ? "Unavailable"
            : "Checking..."}
      </p>
    </div>

    <div className="rounded-xl border border-[#284663] bg-[#0B2036] p-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <p className="text-sm font-semibold text-[#E8F2FF]">
            AI Services
          </p>

          <p className="mt-2 text-xs text-[#91ACC5]">
            Independent health monitoring not connected
          </p>
        </div>

        <span
          aria-hidden="true"
          className="h-3 w-3 shrink-0 rounded-full bg-[#64748B]"
        />
      </div>

      <p className="mt-5 text-sm font-semibold text-[#94A3B8]">
        Not monitored
      </p>
    </div>
  </div>
</section>
  );

  const activityPanel = (
    <section id="activity" className="scroll-mt-8 rounded-2xl border border-[#284663] bg-[#10263E] p-6">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-xl font-semibold">Recent Activity</h2>
              <p className="mt-1 text-sm text-[#9BB6CE]">Latest recorded business operations.</p>
            </div>
            <Link href="/activity" className="rounded-xl border border-[#3B5C7B] px-4 py-2 text-sm font-medium text-[#9BD6F2] transition hover:bg-[#1B3A56]">View All Activity →</Link>
          </div>
          {activityLoading ? (
            <p className="py-6 text-center text-sm text-[#9BB6CE]">Loading recent activity...</p>
          ) : activityError ? (
            <p className="py-6 text-center text-sm text-[#E6B4A5]">Recent activity is temporarily unavailable.</p>
          ) : recentActivity.length === 0 ? (
            <p className="py-6 text-center text-sm text-[#9BB6CE]">No recent activity recorded.</p>
          ) : (
            <div className="divide-y divide-[#284663]">
              {recentActivity.map((entry) => (
                <div key={entry.id} className="flex flex-wrap items-center justify-between gap-3 py-4">
                  <div>
                    <p className="text-sm font-semibold">{entry.action.replaceAll(".", " ").replace(/\b\w/g, (letter) => letter.toUpperCase())}</p>
                    <p className="mt-1 text-xs text-[#8EACC6]">{entry.module_key ?? "System"}</p>
                  </div>
                  <time dateTime={entry.created_at} className="text-xs text-[#8EACC6]">{new Date(entry.created_at).toLocaleString()}</time>
                </div>
              ))}
            </div>
          )}
        </section>
  );


  const moduleRank = (key: string) => {
    const index = CORE_MODULE_ORDER.indexOf(key);
    return index === -1 ? Number.MAX_SAFE_INTEGER : index;
  };
  // A presentation-only copy: preserve sidebar navigation, registry order and shortcut assignments.
  const launcherModules = [...OPOSSUM_MODULES].sort((a, b) => moduleRank(a.key) - moduleRank(b.key));

  const compactModules = !panelLayout.showModuleText;
  const moduleLauncher=(
    <section
      id="modules"
      aria-labelledby="core-module-launcher-heading"
      className={`core-module-launcher rounded-2xl border border-[#284663] bg-[#10263E] p-5 sm:p-6${compactModules ? " core-module-launcher--compact" : ""}`}
    >
      <h2 id="core-module-launcher-heading" className="mb-4 text-xl font-semibold">Business modules</h2>
      <div className="core-module-grid">
        {launcherModules.map(module => (
          <Link
            key={module.key}
            href={module.href}
            className="core-module-card"
            aria-label={compactModules ? module.name : undefined}
            title={compactModules ? module.name : undefined}
            style={{ "--core-card-accent": module.color } as CSSProperties}
          >
            <span className="core-module-icon" aria-hidden="true">
              <ModuleIcon moduleKey={module.key} size={48} />
            </span>
            {compactModules && <span className="core-module-card-code" aria-hidden="true">{module.symbol}</span>}
            {!compactModules && <>
              <span className="core-module-card-copy">
                <span className="core-module-card-title">{module.name}</span>
                <span className="core-module-card-description">{module.description}</span>
              </span>
              <span className="core-module-card-link-mark" aria-hidden="true">↗</span>
            </>}
          </Link>
        ))}
      </div>
    </section>
  );
  return (
    <main className="min-h-screen bg-[#071525] text-[#E8F2FF]">
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-[#1C4264] bg-[#091B30] px-6 py-5 sm:px-10">
        <div><p className="text-xs font-semibold text-[#76C7FF]">OPSM CORE</p><h1 className="mt-1 text-2xl font-semibold">{workspaceName}</h1></div>
        {logoUrl&&<img src={logoUrl} alt={workspaceName} className={`max-h-20 max-w-44 object-contain ${/^Fibonatree\b/i.test(workspaceName)?"brightness-0 invert":""}`}/>}
      </header>
      <div className="mx-auto max-w-[100rem] px-4 py-6 sm:px-8">
        <DashboardPanels layout={panelLayout} sections={{
            atAGlance:<BusinessKpis model={model}/>,
            actionCenter:<ActionCenter model={model}/>,
            quickActions:<QuickActions role={role}/>,
            projectPortfolio:<ProjectPortfolio model={model}/>,
            projectGantt:<CoreProjectGantt model={model}/>,
            businessCalendar:<BusinessCalendar model={model}/>,
            moduleLauncher,
            aiCommand:<CoreIntelligenceQuickAccess />,
            recentActivity:activityPanel,
            systemStatus,
          }}/>
      </div>
    </main>
  );
}
