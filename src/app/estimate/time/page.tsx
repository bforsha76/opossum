"use client";

import { useEffect, useState } from "react";

type Process = { key:string; name:string; group:string|null; quotedHours:number; seconds:number };
type Timer = { id:string; estimateId:string; revision:string; processKey:string; name:string; startedAt:string };
type View = { title?:string; linked?:boolean; canLog?:boolean; processes:Process[]; active:Timer|null };
const field = "rounded-lg border border-[#416381] bg-[#102438] px-3 py-2 text-white";
const button = field + " font-semibold disabled:opacity-50";
function localDate() {
  const now = new Date();
  return [now.getFullYear(),String(now.getMonth()+1).padStart(2,"0"),String(now.getDate()).padStart(2,"0")].join("-");
}
function timerClock(seconds:number) {
  return [Math.floor(seconds/3600),Math.floor(seconds/60)%60,seconds%60].map(n=>String(n).padStart(2,"0")).join(":");
}
export default function EstimateTime() {
  const [view,setView] = useState<View|null>(null);
  const [selected,select] = useState("");
  const [date,setDate] = useState("");
  const [hours,setHours] = useState("");
  const [error,setError] = useState("");
  const [notice,setNotice] = useState("");
  const [busy,setBusy] = useState(false);
  const [version,refresh] = useState(0);
  const [now,setNow] = useState(0);
  useEffect(()=>{setDate(localDate());},[]);
  useEffect(()=>{
    const controller = new AbortController();
    const query = new URLSearchParams(window.location.search);
    setView(null);
    setError("");
    async function load() {
      const res = await fetch("/api/estimates/time?"+query,{signal:controller.signal,cache:"no-store"});
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      if (!controller.signal.aborted) {
        setView(data);
        select(query.get("process") ?? data.processes[0]?.key ?? "");
        setNow(Date.now());
      }
    }
    load().catch(e=>{ if (!controller.signal.aborted) setError(e.message); });
    return ()=>controller.abort();
  },[version]);
  useEffect(()=>{
    if (!view?.active) return;
    const id = window.setInterval(()=>setNow(Date.now()),1000);
    return ()=>window.clearInterval(id);
  },[view?.active]);
  function choose(key:string) {
    const url = new URL(window.location.href);
    url.searchParams.set("process",key);
    window.history.replaceState(null,"",url);
    select(key); setNotice(""); setError("");
  }
  const process = view?.processes.find(p=>p.key === selected);
  async function save(action:"start"|"stop"|"manual") {
    if (busy) return;
    setBusy(true); setError(""); setNotice("");
    try {
      const q = new URLSearchParams(window.location.search);
      const body = {workspaceId:q.get("workspaceId"),estimateId:q.get("estimateId"),revision:q.get("revision"),
        action,processKey:selected,workDate:action === "start" ? localDate() : date,hours:action === "manual" ? hours : null};
      const storageKey = "estimate-time:"+JSON.stringify(body);
      const entryId = action === "stop" ? view?.active?.id : sessionStorage.getItem(storageKey) || crypto.randomUUID();
      if (action !== "stop") sessionStorage.setItem(storageKey,entryId!);
      const res = await fetch("/api/estimates/time",{method:"POST",headers:{"Content-Type":"application/json"},
        body:JSON.stringify({...body,entryId})});
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not save time.");
      sessionStorage.removeItem(storageKey);
      setHours(""); setView(null);
      setNotice(action === "start" ? "Timer started." : "Time recorded.");
      refresh(v=>v+1);
    } catch (e) {setError(e instanceof Error ? e.message : "Could not save time.");}
    finally {setBusy(false);}
  }
  return <main className="mx-auto max-w-3xl space-y-5 rounded-2xl bg-[#0B1D30] p-6 text-[#E8F2FF]">
    <a href="/estimate" className="text-[#91C8FF] underline">Return to Estimates</a>
    <h1 className="text-2xl font-bold">{view?.title || "Shop time"}</h1>
    {error && <p role="alert">{error} <button className={button} onClick={()=>refresh(v=>v+1)}>Refresh</button></p>}
    {notice && <p role="status">{notice}</p>}
    {!view && !error && <p>Loading shop time…</p>}
    {view?.active && <section className="space-y-3 rounded-xl border border-[#416381] p-4">
      <h2 className="font-semibold">My running timer · {view.active.name}</h2>
      <p className="font-mono">{timerClock(Math.max(0,Math.floor((now-Date.parse(view.active.startedAt))/1000)))}</p>
      <button className={button} disabled={busy || view.canLog === false} onClick={()=>save("stop")}>Stop and record time</button>
    </section>}
    {view && !view.title && !view.active && <p>You have no running timer. Open a saved estimate and choose Labor time to begin.</p>}
    {view?.title && <>
      <p>Estimate revision {new URLSearchParams(window.location.search).get("revision")}</p>
      {!view.linked && <p>To record shop time, choose a revision linked to an active project.</p>}
      {view.processes.length === 0 ? <p>This revision has no hourly labor lines.</p> :
        <label className="grid gap-2">Shop process
          <select className={field} value={process ? selected : ""} onChange={e=>choose(e.target.value)}>
            <option disabled value="">Choose a process</option>
            {view.processes.map(p=><option key={p.key} value={p.key}>{p.key} · {p.group ? p.group+" / " : ""}{p.name}</option>)}
          </select>
        </label>}
      {process && <>
        <p>Quoted <strong>{process.quotedHours} hr</strong> · Recorded by the team <strong>{(process.seconds/3600).toFixed(2)} hr</strong></p>
        <button className={button} onClick={async ()=>{
          const url=new URL(window.location.href); url.searchParams.set("process",selected);
          try {await navigator.clipboard.writeText(url.href);setNotice("Process link copied.");}
          catch {choose(selected);setNotice("Copy the process link from the address bar.");}
        }}>Copy process link</button>
        {view.canLog && view.linked && <section className="space-y-4">
          <button disabled={busy || !!view.active} className={button} onClick={()=>save("start")}>Start timer</button>
          <form className="grid gap-3 border-t border-[#416381] pt-4" onSubmit={e=>{e.preventDefault();void save("manual");}}>
            <h2 className="font-semibold">Enter time manually</h2>
            <label className="grid gap-1">Work date<input type="date" required className={field} value={date} onChange={e=>setDate(e.target.value)} /></label>
            <label className="grid gap-1">Hours worked<input type="number" min="0.0003" step="any" max="24" required className={field}
              placeholder="e.g. 1.5" value={hours} onChange={e=>setHours(e.target.value)} /></label>
            <button className={button} disabled={busy || !hours}>Save my time</button>
          </form>
        </section>}
      </>}
    </>}
  </main>;
}
