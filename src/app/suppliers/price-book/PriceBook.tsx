"use client";
import {catalogRequest} from "@/components/SharedMaterials";

import { useEffect, useRef, useState, type FormEvent } from "react";


import type { SupplierMaterialPrice } from "@/lib/suppliers/priceBook";

type Entry=SupplierMaterialPrice & {supplierId:string;replacedBy?:string|null;correctedFrom?:string|null};
type Data = { prices: Entry[]; suppliers: { id: string; name: string }[] };
type Material = { id:string; sku: string; unit: string; name: string };

const initial = { supplierId: "", sku: "", unit: "", price: "", effective: "", expiry: "", source: "" };
const field = "mt-1 block w-full rounded-lg border border-[#416D91] bg-[#091B2D] px-3 py-2";
const endpoint = "/api/suppliers/prices";

export default function PriceBook({ workspaceId, canManage, itemId }: { workspaceId: string; canManage: boolean; itemId?:string }) {
  const [data, setData] = useState<Data | null>(null);
  const [materials, setMaterials] = useState<Material[]>([]);
  const [search,setSearch]=useState("");
  const [catalogId,pick]=useState("");
  const [original,correct]=useState<Entry|null>(null);
  const editor=useRef<HTMLFormElement>(null);
  const visible=materials.filter(x=>(x.name+" "+x.sku).toLowerCase().includes(search.trim().toLowerCase()));
  function beginCorrection(row:Entry){
    const found=materials.find(x=>x.sku===row.sku);
    correct(row);pick(found?.id??"");setSearch("");setNotice("");setError("");
    setDraft({supplierId:row.supplierId,sku:found?.sku??"",unit:found?.unit??"",price:row.price,effective:row.effectiveOn,expiry:row.validThrough??"",source:row.source});
    editor.current?.scrollIntoView({block:"start"});
  }
  const [draft, setDraft] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [attempt, setAttempt] = useState(0);
  const request = useRef<{ input: string; id: string } | null>(null);

  useEffect(()=>{
    if(!canManage||itemId)return;
    let active=true;
    void catalogRequest(workspaceId).then(result=>{
      if(!active)return;
      setMaterials(result.items.filter(x=>!x.archived));
    }).catch(e=>{if(active)setError(e.message)});
    return ()=>{active=false};
  },[workspaceId,canManage,itemId,attempt]);

  useEffect(() => {
    const controller = new AbortController();
    void fetch(endpoint + "?" + new URLSearchParams(itemId?{workspaceId,itemId}:{workspaceId}), { signal: controller.signal, cache: "no-store" })
      .then(async response => {
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not load supplier prices.");
        if (!controller.signal.aborted) {
          setData(result);
          if(itemId)setDraft(prev=>({...prev,sku:result.sku,unit:result.unit,effective:result.today}));
        }
      })
      .catch(cause => {
        if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Could not load supplier prices.");
      });
    return () => controller.abort();
  }, [workspaceId, attempt, itemId]);

  function fieldChange(key: keyof typeof initial, value: string) {
    setDraft(previous => ({ ...previous, [key]: value }));
  }

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !canManage) return;
    if(!itemId&&!catalogId){setError("Choose a shared material.");return;}
    if(original&&!window.confirm("Replace "+original.sku+" at $"+original.price+" with "+draft.sku+" at $"+draft.price+" / "+draft.unit+"? The original will remain in history."))return;
    setBusy(true);
    setError("");
    setNotice("");
    const input = JSON.stringify([draft,catalogId,itemId,original?.id]);
    if (request.current?.input !== input) request.current = { input, id: crypto.randomUUID() };
    try {
      const response = await fetch(endpoint, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...draft, workspaceId, catalogId, itemId, supersedes:original?.id, requestId: request.current.id }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not record the supplier price.");
      request.current = null;
      setDraft(previous => ({ ...previous, price: "", source: "" }));
      correct(null);setNotice(original?"Correction saved. The original is retained in history.":itemId?"Supplier price recorded. Return to Projects and retry Purchase materials.":"Supplier price recorded.");
      setAttempt(previous => previous + 1);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not record the supplier price.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4">
      {error && <p role="alert" className="text-rose-200">{error}</p>}
      {notice && <p role="status" className="text-emerald-200">{notice}</p>}
      {!data && !error && <p role="status">Loading prices…</p>}
      {canManage && data && !data.suppliers.length && <p>Add a supplier first to record a price.</p>}
      {canManage && !!data?.suppliers.length && (
        <form ref={editor} onSubmit={save} className="space-y-3 rounded-xl border border-[#355979] bg-[#10263E] p-4">
          <h2 className="font-semibold">{original?"Correct supplier price":"Record supplier price"}</h2>
          {original&&<p className="text-amber-200">Correcting {original.supplier} · {original.sku} · {original.source} <button type="button" disabled={busy} className="underline" onClick={()=>{correct(null);pick("");setDraft(initial);setSearch("");setError("")}}>Cancel correction</button></p>}
          <fieldset disabled={busy} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <label>Supplier
              <select required className={field} value={draft.supplierId} onChange={event => fieldChange("supplierId", event.target.value)}>
                <option value="">Choose supplier</option>
                {data.suppliers.map(supplier => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}
              </select>
            </label>
            {!itemId&&<>
            <label>Find a material
              <input type="search" className={field} placeholder="Name or SKU" value={search} onChange={e=>{setSearch(e.target.value);pick("");setDraft(d=>({...d,sku:"",unit:""}))}}/>
            </label>
            <label>Shared material
              <select required className={field} value={catalogId} onChange={e=>{
                const x=materials.find(m=>m.id===e.target.value);
                pick(x?.id??"");setDraft(d=>({...d,sku:x?.sku??"",unit:x?.unit??""}));
              }}>
                <option value="">{visible.length?"Choose material":"No match · check Inventory"}</option>
                {visible.map(x=><option key={x.id} value={x.id}>{x.name} · {x.sku}</option>)}
              </select>
            </label>
            </>}
            <label>Material SKU<input className={field} readOnly value={draft.sku}/></label>
            <label>Unit of measure<input className={field} readOnly value={draft.unit}/></label>
            <label>Unit price (USD)
              <input required type="number" step="0.01" min={itemId?"0.01":"0"} max="999999999.99" className={field} value={draft.price}
                onChange={event => fieldChange("price", event.target.value)} />
            </label>
            <label>Effective date
              <input required type="date" className={field} readOnly={!!itemId} value={draft.effective} onChange={event => fieldChange("effective", event.target.value)} />
            </label>
            <label>Expiration date (optional)
              <input type="date" min={draft.effective} className={field} value={draft.expiry} onChange={event => fieldChange("expiry", event.target.value)} />
            </label>
            <label className="sm:col-span-2">Source or reference
              <input required maxLength={200} placeholder="e.g. Vendor quote Q-1234" className={field} value={draft.source}
                onChange={event => fieldChange("source", event.target.value)} />
            </label>
          </fieldset>
          <p className="text-sm text-[#A7C4DC]">Without an expiration date, a price is flagged as stale after 30 days.</p>
          <button type="submit" disabled={busy} className="rounded-lg bg-[#E6D58A] px-3 py-2 font-semibold text-[#08182B] disabled:opacity-50">{original?"Save correction":"Save supplier price"}</button>
        </form>
      )}
      {data && <section className="space-y-3 rounded-xl border border-[#355979] bg-[#10263E] p-4">
        <h2 className="font-semibold">Recent price entries</h2>
        {data.prices.length ? <ul className="divide-y divide-[#294B6C]">
          {data.prices.map(price => (
            <li key={price.id} className="py-2 text-sm">
              <p className="font-semibold">{price.sku} · {price.supplier} · ${price.price} / {price.unit}</p>
              <p className="text-[#A7C4DC]">{price.effectiveOn} · {price.source}{price.validThrough ? ` · Valid through ${price.validThrough}` : ""}</p>
              {price.correctedFrom&&<p>Corrected from {price.correctedFrom}</p>}
              {price.replacedBy?<p className="text-amber-200">Superseded · {price.replacedBy}</p>:canManage&&!itemId&&<button type="button" className="mt-2 text-[#F6DD90] underline" disabled={busy} onClick={()=>beginCorrection(price)}>Correct entry</button>}
              {!price.replacedBy&&price.status !== "current" && <p className="capitalize text-amber-200">{price.status}</p>}
            </li>
          ))}
        </ul> : <p>No supplier prices recorded yet.</p>}
      </section>}
    </div>
  );
}

// Workspace material catalog 063

// Matched material vendor price v1

// OPOSSUM supplier corrections 064
