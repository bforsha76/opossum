"use client";

import Link from "next/link";
import { useEffect, useState, type FormEvent } from "react";
import { usePathname } from "next/navigation";

type Workspace = {id:string; name:string; role:string};
export type WorkspaceInfo = {
  userId:string; workspaces:Workspace[]; current:Workspace|null;
  members:{displayName:string;role:string;status:string}[];
};
const signal="opossum-workspace-context-changed-v1";

export async function readWorkspaceInfo(signal?: AbortSignal): Promise<WorkspaceInfo|null> {
  const response=await fetch("/api/workspaces",{cache:"no-store",signal});
  if(response.status===401)return null;
  const data=await response.json();
  if(!response.ok || !Array.isArray(data.workspaces))throw Error(data.error||"Workspace unavailable.");
  return data;
}

function useWorkspaceInfo() {
  const path=usePathname();
  const [data,setData]=useState<WorkspaceInfo|null>();
  const [error,setError]=useState("");
  const [revision,setRevision]=useState(0);
  useEffect(()=>{
    const ctrl=new AbortController();
    readWorkspaceInfo(ctrl.signal).then(value=>{
      if(!ctrl.signal.aborted){setData(value);setError("");}
    }).catch(e=>{if(!ctrl.signal.aborted){setData(undefined);setError(e.message);}});
    return ()=>ctrl.abort();
  },[path,revision]);
  return {data,error,refresh:()=>setRevision(n=>n+1)};
}
async function action(body:object) {
  const res=await fetch("/api/workspaces",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(body)});
  const data=await res.json();
  if(!res.ok)throw Error(data.error||"Workspace operation failed.");
  return data;
}
function navigateAfterSelection() {
  // Notify other same-origin tabs. This is a UI convenience, not authorization.
  try{localStorage.setItem(signal,crypto.randomUUID());}catch{/* other tabs should be manually refreshed */}
  // Full navigation intentionally clears client router state after a context change.
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination
  window.location.assign("/");
}
const field="w-full min-w-0 rounded-lg border border-[#426584] bg-[#08182B] px-3 py-2 text-sm text-[#E8F2FF]";
const button="rounded-lg border border-[#426584] bg-[#173B5C] px-3 py-2 text-sm font-semibold text-[#E8F2FF] disabled:opacity-50";

export function WorkspaceSwitcher({collapsed}:{collapsed:boolean}) {
  const {data,error}=useWorkspaceInfo();
  const [busy,setBusy]=useState(false);
  const [problem,setProblem]=useState("");
  useEffect(()=>{
    const listener=(event:StorageEvent)=>{
      if(event.key===signal){
        // eslint-disable-next-line @next/next/no-location-assign-relative-destination
        window.location.assign("/");
      }
    };
    window.addEventListener("storage",listener);
    return ()=>window.removeEventListener("storage",listener);
  },[]);
  async function select(id:string) {
    if(!id||id===data?.current?.id)return;
    if(!window.confirm("Switch workspace? Save your work in ALL OPSM tabs first. Open tabs will return to CORE."))return;
    setBusy(true);setProblem("");
    try{await action({action:"select",workspaceId:id});navigateAfterSelection();}
    catch(e){setProblem(e instanceof Error?e.message:"Switch failed.");setBusy(false);}
  }
  if(data===null)return null;
  if(!data)return error?<p className="mb-3 text-xs text-rose-200">Workspace unavailable. <Link href="/workspaces">Details</Link></p>:null;

  return <div className={`mb-5 space-y-2 border-b border-[#294A70] pb-4 ${collapsed ? "md:hidden" : ""}`}>
    <label className="block text-xs text-[#A9C3D9]" htmlFor="active-workspace">Active workspace</label>
    <select id="active-workspace" className={field} value={data.current?.id??""} disabled={busy} onChange={e=>void select(e.target.value)}>
      <option value="" disabled>Choose workspace</option>
      {data.workspaces.map(w=><option key={w.id} value={w.id}>{w.name}</option>)}
    </select>
    {data.current&&<p className="text-xs text-[#A9C3D9]">Role: {data.current.role}</p>}
    {problem&&<p role="alert" className="text-xs text-rose-200">{problem}</p>}
  </div>;
}

export function WorkspaceManagement() {
  const {data,error,refresh}=useWorkspaceInfo();
  const [name,setName]=useState("");
  const [email,setEmail]=useState("");
  const [role,setRole]=useState("member");
  const [busy,setBusy]=useState(false);
  const [notice,setNotice]=useState("");
  async function create(e:FormEvent) {
    e.preventDefault();
    if(!window.confirm("Create a new empty business workspace and switch to it? Save any work in other tabs first."))return;
    setBusy(true);setNotice("");
    try{await action({action:"create",name});navigateAfterSelection();}
    catch(e){setNotice(e instanceof Error?e.message:"Creation failed.");setBusy(false);}
  }
  async function add(e:FormEvent) {
    e.preventDefault();
    if(!data?.current || !window.confirm(`Grant ${email} the ${role} role in ${data.current.name}?`))return;
    setBusy(true);setNotice("");
    try{await action({action:"addMember",workspaceId:data.current.id,email,role});
      setEmail("");setNotice("Member added. They can sign in and select this workspace.");refresh();
    }catch(e){setNotice(e instanceof Error?e.message:"Could not add member.");}
    finally{setBusy(false);}
  }
  return <main className="mx-auto min-h-screen max-w-4xl space-y-6 bg-[#071525] p-6 text-[#E8F2FF]">
    <Link href="/preferences" className="inline-block text-sm text-[#76C7FF] hover:underline">← Back to Preferences</Link>
    <h1 className="text-2xl font-semibold">Workspace management</h1>
    {error&&<p role="alert">{error}</p>}
    {data===null&&<Link href="/login" className="text-[#76C7FF] underline">Sign in to manage workspaces</Link>}
    {data===undefined&&!error&&<p>Loading your workspaces…</p>}
    {data&&<>
      <section className="space-y-3 rounded-xl border border-[#294A70] bg-[#0C2036] p-5">
        <h2 className="text-lg font-semibold">Your workspaces</h2>
        <ul className="space-y-2">{data.workspaces.map(w=><li key={w.id}>{w.name} · {w.role}{w.id===data.current?.id?" · Current":""}</li>)}</ul>
        <p className="text-sm text-[#A9C3D9]">Use the sidebar to select an existing workspace. Save open work before switching.</p>
      </section>
      <form onSubmit={create} className="space-y-3 rounded-xl border border-[#294A70] bg-[#0C2036] p-5">
        <h2 className="text-lg font-semibold">Create workspace</h2>
        <p className="text-sm text-[#A9C3D9]">Creates empty business records and initializes standard inventory configuration. Your existing workspaces are unchanged.</p>
        <label className="block text-sm">Business workspace name<input className={field} required maxLength={150} value={name} onChange={e=>setName(e.target.value)} /></label>
        <button className={button} disabled={busy||!name.trim()} type="submit">Create and switch</button>
      </form>
      {data.current?.role==="owner"&&<section className="space-y-4 rounded-xl border border-[#294A70] bg-[#0C2036] p-5">
        <h2 className="text-lg font-semibold">Members of {data.current.name}</h2>
        <ul className="space-y-2">{data.members.map((m,i)=><li key={i}>{m.displayName} · {m.role} · {m.status}</li>)}</ul>
        <form onSubmit={add} className="space-y-3 border-t border-[#294A70] pt-4">
          <h3 className="font-semibold">Add existing verified account</h3>
          <p className="text-sm text-[#A9C3D9]">The person must already have an active verified OPSM account. This does not send an invitation, change existing roles or restore suspended membership.</p>
          <label className="block text-sm">OPSM account email<input className={field} type="email" required maxLength={254} value={email} onChange={e=>setEmail(e.target.value)} /></label>
          <label className="block text-sm">Role<select className={field} value={role} onChange={e=>setRole(e.target.value)}>
            <option value="member">Member</option><option value="viewer">Viewer</option><option value="manager">Manager</option><option value="admin">Admin</option>
          </select></label>
          <p className="text-xs text-[#A9C3D9]">Managers can manage estimates; some purchasing and registration workflows require admin. Grant only necessary access.</p>
          <button disabled={busy} className={button} type="submit">Add member</button>
        </form>
      </section>}
    </>}
    {notice&&<p role="status" className="rounded-lg border border-[#426584] p-3">{notice}</p>}
  </main>;
}
