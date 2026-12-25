"use client";
import {useEffect,useState,useRef} from "react";
import {findMaterials,quantityLabel,stockLabel,selectable,type MaterialChoice} from "@/lib/inventory/materialSelection";
export type SharedMaterial={id:string;name:string;sku:string;category:string;unit:string;unitCost:number;supplier:string;notes:string;createdAt:string;updatedAt:string;hardwood?:unknown;archived:boolean;revision:number};
type Data={workspaceId:string;manage:boolean;choices:MaterialChoice[];items:SharedMaterial[]};
const endpoint="/api/inventory/catalog";
export async function catalogRequest(workspaceId?:string,action?:string,items?:unknown[]):Promise<Data>{
 const res=await fetch(endpoint+(workspaceId?"?workspaceId="+encodeURIComponent(workspaceId):""),action?
  {method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({workspaceId,action,items})}:{cache:"no-store"});
 const data=await res.json();
 if(!res.ok||!Array.isArray(data?.items)||!Array.isArray(data?.choices)||(workspaceId&&data.workspaceId!==workspaceId))throw Error(data?.error||"Shared catalog unavailable.");
 return data;
}
export function displayMaterial(x:SharedMaterial){
 return {...x,estimatedMaterial:true as const,hardwood:x.hardwood??undefined,quantity:0,reorderLevel:0,location:""};
}
export function useMaterialCatalog(workspaceId?:string){
 const [result,setResult]=useState<Data>();
 const [error,setError]=useState("");
 const [busy,setBusy]=useState(false);
 const [attempt,setAttempt]=useState(0);
 const lock=useRef(false);
 const serial=useRef(0);
 const data=workspaceId&&workspaceId!==result?.workspaceId?undefined:result;
 useEffect(()=>{
   let active=true;
   const n=++serial.current;
   void catalogRequest(workspaceId).then(x=>{if(active&&serial.current===n){setResult(x);setError("")}})
     .catch(e=>{if(active&&serial.current===n){setResult(undefined);setError(e.message)}});
   return ()=>{active=false};
 },[workspaceId,attempt]);
 async function save(action:string,items:unknown[]){
   if(!data?.manage)throw Error("An owner or admin can update the shared catalog.");
   if(lock.current)throw Error("Please wait for the previous save.");
   lock.current=true;setBusy(true);serial.current++;
   try{
    const next=await catalogRequest(data.workspaceId,action,items);
    setResult(next);setError("");
   }finally{setBusy(false);lock.current=false;}
 }
 return {data,error,busy,save,refresh:()=>setAttempt(v=>v+1)};
}
type BrowserItem={id:string;sku:string;name:string;unit:string;unitCost:number;estimatedMaterial?:boolean;supplier:string;notes:string};
export function CatalogControls({catalog,local}:{catalog:ReturnType<typeof useMaterialCatalog>;local:BrowserItem[]}){
 const [selected,choose]=useState<string[]>([]);
 const [message,tell]=useState("");
 const {data,busy}=catalog;
 const [search,setSearch]=useState("");
 const results=findMaterials(data?.choices??[],search);
 const key=(x:BrowserItem)=>x.sku.trim().toUpperCase()||"MAT-"+x.id.split("-").join("").toUpperCase();
 const candidates=local.filter(x=>x.estimatedMaterial&&!data?.items.some(y=>y.id.toLowerCase()===x.id.toLowerCase()));
 const blocked=(x:BrowserItem)=>data?.items.some(y=>y.sku===key(x))||candidates.filter(y=>key(y)===key(x)).length>1;
 const chosen=candidates.filter(x=>selected.includes(x.id)&&!blocked(x));
 const btn="rounded-lg border border-[#426584] px-3 py-2 text-sm font-semibold text-[#B4DAFF] disabled:opacity-50";
 async function run(action:string,rows:unknown[]){
   tell("");
   try{await catalog.save(action,rows);choose([]);tell(action==="import"?rows.length+" materials imported. Browser originals retained.":"Material restored.");}
   catch(e){tell(e instanceof Error?e.message:"Save failed.");}
 }
 return <div className="space-y-3 text-sm text-[#B9D4EE]">
  <div className="flex flex-wrap items-center gap-3"><strong>{data?"Shared workspace catalog":catalog.error||"Loading shared catalog…"}</strong>
   <button type="button" disabled={busy} className={btn} onClick={()=>{choose([]);tell("");catalog.refresh()}}>Refresh catalog</button></div>
  {data&&<details className="rounded-lg border border-[#375674] p-3">
   <summary className="cursor-pointer font-semibold">Estimate availability ({data.choices.length})</summary>
   <input type="search" aria-label="Search shared materials" placeholder="Search name, SKU, supplier, category or reference" value={search}
    onChange={e=>setSearch(e.target.value)} className="my-3 w-full rounded-lg border border-[#426584] bg-[#08182B] p-3"/>
   <div className="max-h-80 overflow-auto">
    {!results.length&&<p>No matching materials.</p>}
    {results.map(m=><div key={m.id} className="flex flex-wrap justify-between gap-2 border-t border-[#375674] py-3">
     <span>{m.name} · {m.sku||"No SKU"} · ${m.unitCost.toFixed(2)} / {m.unit}</span>
     <span className={selectable(m)?"text-[#91D8EF]":"text-amber-200"}>{m.available===null||!selectable(m)?stockLabel(m):
       [m.reference,"On hand "+quantityLabel(m.onHand,m.unit),"Reserved "+quantityLabel(m.reserved,m.unit),"Available "+quantityLabel(m.available,m.unit)].join(" · ")}</span>
    </div>)}
   </div>
  </details>}
  {data?.manage&&!!candidates.length&&<details className="rounded-lg border border-[#375674] p-3">
   <summary className="cursor-pointer font-semibold">Import browser materials ({candidates.length})</summary>
   <p className="my-3">Select only materials intended for this workspace ({data.workspaceId}). Cost, supplier and notes will be shared. No inventory will be received. Duplicate SKUs are blocked.</p>
   <button type="button" className={btn} disabled={busy} onClick={()=>choose(candidates.filter(x=>!blocked(x)).slice(0,250).map(x=>x.id))}>Select up to 250 eligible items</button>
   {candidates.map(x=><label key={x.id} className="my-2 block"><input type="checkbox" disabled={busy||!!blocked(x)} checked={!blocked(x)&&selected.includes(x.id)} onChange={e=>choose(e.target.checked?[...selected,x.id]:selected.filter(i=>i!==x.id))}/> {x.name} · {key(x)} · ${x.unitCost} / {x.unit} · {x.supplier} {x.notes} {blocked(x)&&<strong className="text-amber-200">Duplicate SKU</strong>}</label>)}
   <button type="button" disabled={busy||!chosen.length||chosen.length>250} className={btn} onClick={()=>void run("import",chosen)}>Import selected ({chosen.length})</button>
  </details>}
  {data?.manage&&data.items.some(x=>x.archived)&&<details><summary>Archived materials</summary>{data.items.filter(x=>x.archived).map(x=><div key={x.id}>{x.name} · {x.sku} <button type="button" disabled={busy} className={btn} onClick={()=>void run("restore",[x])}>Restore</button></div>)}</details>}
  <p role="status">{message}</p>
 </div>;
}

// Workspace material catalog 063
