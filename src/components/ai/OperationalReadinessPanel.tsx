"use client";
import {useEffect,useRef,useState} from "react";
import OperationalPilotPanel from "./OperationalPilotPanel";
import {isOperationalReadiness} from "@/lib/ai/orchestration/operational/contracts";

export default function OperationalReadinessPanel({workspaceId}:{workspaceId:string}) {
  const [status,setStatus] = useState<"idle"|"checking"|"verified"|"unavailable">("idle");
  const pending = useRef<AbortController|null>(null);
  useEffect(() => {
    return () => { pending.current?.abort(); pending.current=null; };
  },[workspaceId]);
  async function inspect() {
    pending.current?.abort();
    const controller = new AbortController();
    pending.current = controller;
    setStatus("checking");
    const timeout = setTimeout(()=>controller.abort(),15000);
    try {
      const response = await fetch("/api/ai/orchestration/operational-readiness", {
        method:"POST",credentials:"same-origin",cache:"no-store",redirect:"error",signal:controller.signal,
      });
      const value: unknown = response.ok ? await response.json() : null;
      if (pending.current === controller) setStatus(isOperationalReadiness(value) ? "verified" : "unavailable");
    } catch { if (pending.current === controller) setStatus("unavailable"); }
    finally { clearTimeout(timeout); if (pending.current === controller) pending.current=null; }
  }
  return (
    <section className="border-t border-[#28577A] p-6 sm:px-8" aria-label="AI operational readiness">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-white">Operational readiness</h3>
          <p className="mt-1 text-sm text-[#A7C4DC]">The foundation check applies to the pre-installation database. The separate controlled pilot below requires a restricted runtime and independent owner approval.</p>
        </div>
        <button type="button" onClick={inspect} disabled={status==="checking"} className="rounded-xl border border-[#38BDF8]/40 px-4 py-2 text-sm font-medium text-[#70D6FF] disabled:opacity-50">
          {status==="checking"?"Checking…":"Check readiness"}
        </button>
      </div>
      <div aria-live="polite" className="mt-3 text-sm text-[#DCE6F0]">
        {status==="verified" && "Database foundation 088 verified. Runtime authorization, durable workers, approvals and provider dispatch remain disabled."}
        {status==="unavailable" && "Pre-installation readiness could not be verified. A deployed runtime uses the separate pilot controls; this check does not enable execution."}
      </div>
      <OperationalPilotPanel key={workspaceId} />
    </section>
  );
}
