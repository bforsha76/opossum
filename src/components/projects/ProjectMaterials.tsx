"use client";
import {catalogRequest} from "@/components/SharedMaterials";

import PriceBook from "@/app/suppliers/price-book/PriceBook";
import RegisterInventoryItem from "@/app/inventory/register/RegisterInventoryItem";
import { useEffect, useRef, useState, type FormEvent } from "react";

type Material = {
  key: string;
  name: string;
  unit: string;
  required: string;
  onHand: string | null;
  stockLocation: string | null;
  shortage: string | null;
  reserved: string | null;
  issued: string | null;
  returned: string | null;
  netUsed: string | null;
  available: string | null;
  locations: { id: string; name: string; available: string }[];
  status: "matched" | "needs_match" | "unit_mismatch";
  sources: MaterialSource[];
};
type MaterialSource = { catalogId?: string | null; estimateId: string; reference: string; revision: string; line: string; description: string; group: string | null };
type InventoryOption = { sku?:string|null; reused?:boolean; id: string; name: string; reference: string; unit: string; stockLocation: string | null };
type Reservation = {
  id: string;
  itemId: string;
  name: string;
  location: string;
  quantity: string;
  unit: string;
  balances: { id: string; name: string; quantity: string }[];
};
type ReturnLocation = { id: string; name: string };
type Issue = {
  id: string;
  name: string;
  location: string;
  locationId: string;
  batch: string;
  unit: string;
  issued: string;
  returned: string;
  returnable: string;
  returns: { id: string; quantity: string; location: string; reserved: boolean }[];
};
type MaterialPlan = {
  awardCount: number;
  materials: Material[];
  reservations: Reservation[];
  issues: Issue[];
  returnLocations: ReturnLocation[];
};

function formatQuantity(amount: string) {
  return amount.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");
}

const endpoint = "/api/projects/materials";
const button = "rounded-lg border border-[#416D91] px-3 py-2 text-[#E8F2FF] hover:bg-[#173B5B] disabled:opacity-50";

async function changeReservation(data: object) {
  const response = await fetch(endpoint, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(data),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error || "Could not update the project material.");
}

function ReserveMaterial({ workspaceId, projectId, material, onSaved }: {
  workspaceId: string;
  projectId: string;
  material: Material;
  onSaved: () => void;
}) {
  const locations = material.locations.filter(location => Number(location.available) > 0);
  const [locationId, setLocationId] = useState(
    locations.find(location => location.name === material.stockLocation)?.id ?? (locations.length === 1 ? locations[0].id : "")
  );
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const request = useRef<{ payload: string; id: string } | null>(null);

  async function reserve(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const payload = { action: "reserve", workspaceId, projectId, itemId: material.key, locationId, amount };
    const serialized = JSON.stringify(payload);
    if (request.current?.payload !== serialized) request.current = { payload: serialized, id: crypto.randomUUID() };
    setBusy(true);
    setProblem("");
    try {
      await changeReservation({ ...payload, requestId: request.current.id });
      onSaved();
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Could not reserve stock.");
      setBusy(false);
    }
  }

  return (
    <form className="mt-2 grid min-w-52 gap-2 text-xs font-normal" onSubmit={reserve}>
      <label className="grid gap-1">Stock location
        <select value={locationId} required disabled={busy} className={button} onChange={event => setLocationId(event.target.value)}>
          <option value="">Choose location</option>
          {locations.map(location => <option key={location.id} value={location.id}>
            {location.name} · {formatQuantity(location.available)} available
          </option>)}
        </select>
      </label>
      <label className="grid gap-1">Quantity to reserve ({material.unit})
        <input className="rounded-lg border border-[#416D91] bg-[#0B2036] px-2 py-1.5" type="number"
          min="0.000001" step="any" value={amount} required disabled={busy} onChange={event => setAmount(event.target.value)} />
      </label>
      <button type="submit" className={button} disabled={busy || !locationId || !amount}>{busy ? "Reserving…" : "Confirm reservation"}</button>
      {problem && <p role="alert" className="text-rose-200">{problem}</p>}
    </form>
  );
}

function IssueMaterial({ workspaceId, projectId, reservation, onSaved }: {
  workspaceId: string;
  projectId: string;
  reservation: Reservation;
  onSaved: (amount: string) => void;
}) {
  const [balanceId, setBalanceId] = useState(reservation.balances.length === 1 ? reservation.balances[0].id : "");
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const request = useRef<{ payload: string; id: string } | null>(null);

  async function issue(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const payload = { action: "issue", workspaceId, projectId, reservationId: reservation.id, balanceId, amount };
    const serialized = JSON.stringify(payload);
    if (request.current?.payload !== serialized) request.current = { payload: serialized, id: crypto.randomUUID() };
    setBusy(true);
    setProblem("");
    try {
      await changeReservation({ ...payload, requestId: request.current.id });
      onSaved(amount);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Could not issue the material.");
      setBusy(false);
    }
  }

  const balance = reservation.balances.find(row => row.id === balanceId);
  const maximum = balance ? Math.min(Number(balance.quantity), Number(reservation.quantity)) : Number(reservation.quantity);
  return (
    <form className="basis-full grid gap-2 rounded-lg border border-[#284663] p-3 sm:grid-cols-2" onSubmit={issue}>
      <label className="grid gap-1">Stock batch
        <select value={balanceId} required disabled={busy} className={button}
          onChange={event => {
            setBalanceId(event.target.value);
            setAmount("");
          }}>
          <option value="">Choose stock batch</option>
          {reservation.balances.map(row => <option key={row.id} value={row.id}>{row.name} · {formatQuantity(row.quantity)} on hand</option>)}
        </select>
      </label>
      <label className="grid gap-1">Quantity pulled ({reservation.unit})
        <input className="rounded-lg border border-[#416D91] bg-[#0B2036] px-2 py-1.5" type="number"
          min="0.000001" max={maximum} step="any" value={amount} required disabled={busy}
          onChange={event => setAmount(event.target.value)} />
      </label>
      <button type="submit" className={button} disabled={busy || !balanceId || !amount}>{busy ? "Pulling…" : "Confirm pull"}</button>
      {problem && <p role="alert" className="text-rose-200 sm:col-span-2">{problem}</p>}
    </form>
  );
}

function ReturnMaterial({ workspaceId, projectId, issue, locations, onSaved }: {
  workspaceId: string;
  projectId: string;
  issue: Issue;
  locations: ReturnLocation[];
  onSaved: (notice: string) => void;
}) {
  const [amount, setAmount] = useState("");
  const [locationId, setLocationId] = useState(
    locations.some(location => location.id === issue.locationId) ? issue.locationId : ""
  );
  const [disposition, setDisposition] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const request = useRef<{ payload: string; id: string } | null>(null);

  async function returnStock(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const location = locations.find(option => option.id === locationId);
    if (!location || !disposition) return;
    const payload = { action: "return", workspaceId, projectId, issueId: issue.id, amount, locationId, disposition };
    const serialized = JSON.stringify(payload);
    if (request.current?.payload !== serialized) request.current = { payload: serialized, id: crypto.randomUUID() };
    setBusy(true);
    setProblem("");
    try {
      await changeReservation({ ...payload, requestId: request.current.id });
      onSaved(`Returned ${formatQuantity(amount)} ${issue.unit} to ${location.name}. ${disposition === "reserve" ? "Reserved for this job." : "Available for other jobs."}`);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Could not return the material.");
      setBusy(false);
    }
  }

  return (
    <form className="mt-3 grid gap-3 rounded-lg border border-[#284663] p-3 sm:grid-cols-2" onSubmit={returnStock}>
      <label className="grid gap-1">Quantity to return ({issue.unit})
        <input type="number" min="0.000001" max={issue.returnable} step="any" value={amount} required disabled={busy}
          className="rounded-lg border border-[#416D91] bg-[#0B2036] px-2 py-1.5" onChange={event => setAmount(event.target.value)} />
      </label>
      <label className="grid gap-1">Return location
        <select className={button} required disabled={busy} value={locationId} onChange={event => setLocationId(event.target.value)}>
          <option value="">Choose a location</option>
          {locations.map(location => <option key={location.id} value={location.id}>{location.name}</option>)}
        </select>
      </label>
      <label className="grid gap-1">Returned stock
        <select className={button} required disabled={busy} value={disposition} onChange={event => setDisposition(event.target.value)}>
          <option value="">Choose what to do with the stock</option>
          <option value="reserve">Keep reserved for this job</option>
          <option value="release">Make available for other jobs</option>
        </select>
      </label>
      <button type="submit" className={`${button} self-end justify-self-start`} disabled={busy || !amount || !locationId || !disposition}>
        {busy ? "Returning…" : "Confirm return to inventory"}
      </button>
      {problem && <p role="alert" className="text-rose-200 sm:col-span-2">{problem}</p>}
    </form>
  );
}

type EstimateHint = {sku:string;category:string;cost:string};
function materialText(value:unknown){return typeof value==="string"?value.trim().replace(/\s+/g," ").toLowerCase():"";}
async function estimateHint(workspaceId:string,id:string,unit:string):Promise<EstimateHint|undefined>{
  if(!id)return;
  const result=await catalogRequest(workspaceId);
  const item=result.items.find(x=>!x.archived&&materialText(x.id)===materialText(id)&&materialText(x.unit)===materialText(unit));
  if(item)return {sku:item.sku,category:item.category,cost:item.unitCost>0?item.unitCost.toFixed(2):""};
}
function suggestedItem(rows:InventoryOption[],name:string,sku:string){
  const exact=rows.filter(row=>row.reused||Boolean(sku&&materialText(row.sku)===materialText(sku))||((!sku||!row.sku)&&materialText(row.name)===materialText(name)));
  return exact.length===1?exact[0].id:"";
}
function MatchedPrice({workspaceId,itemId,name}:{workspaceId:string;itemId:string;name:string}){
 const [open,setOpen]=useState(false);
 return <div className="mt-2 text-sm font-normal">
   <button type="button" className={button} onClick={()=>setOpen(true)}>Supplier price</button>
   {open&&<dialog aria-label="Supplier price" ref={el=>{if(el&&!el.open)el.showModal()}} onClose={()=>setOpen(false)}
    className="fixed inset-0 m-auto w-[min(850px,94vw)] max-h-[88vh] overflow-auto rounded-xl border border-[#416D91] bg-[#091B2D] p-5 text-white backdrop:bg-black/70">
    <div className="mb-4 flex justify-between gap-4"><strong>{name}</strong><button type="button" className={button} onClick={e=>e.currentTarget.closest("dialog")?.close()}>Close</button></div>
    <PriceBook workspaceId={workspaceId} canManage itemId={itemId}/>
   </dialog>}
 </div>;
}
function MaterialMatcher({ workspaceId, projectId, material, onSaved }: {
  workspaceId: string;
  projectId: string;
  material: Material;
  onSaved: () => void;
}) {
  const [search, setSearch] = useState(material.name.slice(0, 100));
  const [creating, setCreating] = useState(false);
  const catalogId=material.sources[0]?.catalogId??"";
  const [hint,setHint]=useState<EstimateHint>();
  const [options, setOptions] = useState<InventoryOption[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [itemId, setItemId] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ workspaceId, projectId, matchUnit: material.unit, search });
    const initial=search===material.name.slice(0,100);
    async function load() {
      try {
        const info=await estimateHint(workspaceId,catalogId,material.unit);
        if(controller.signal.aborted)return;
        if(initial&&catalogId)query.set("catalog",catalogId);
        if(initial&&info?.sku)query.set("catalogSku",info.sku);
        const response = await fetch(endpoint + "?" + query, { signal: controller.signal, cache: "no-store" });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not load inventory items.");
        if (!controller.signal.aborted) {
          setOptions(result.options);
          setHint(info);
          setItemId(initial&&!result.hasMore?suggestedItem(result.options,material.name,info?.sku??""):"");
          setHasMore(result.hasMore);
          setLoading(false);
        }
      } catch (problem) {
        if (!controller.signal.aborted) {
          setError(problem instanceof Error ? problem.message : "Could not load inventory items.");
          setLoading(false);
        }
      }
    }

    const timer = window.setTimeout(() => void load(), 200);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [workspaceId, projectId, material.unit, material.name, catalogId, search]);

  async function matchItem(selectedId: string) {
    const { estimateId, line } = material.sources[0];
    const response = await fetch(endpoint, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ workspaceId, projectId, estimateId, line, itemId: selectedId }),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Could not save the inventory match.");
    onSaved();
  }

  async function match(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!itemId || loading || saving) return;
    setError("");
    setSaving(true);
    try {
      await matchItem(itemId);
    } catch (problem) {
      setError(problem instanceof Error ? problem.message : "Could not save the inventory match.");
    } finally {
      setSaving(false);
    }
  }

  if (creating) return (
    <RegisterInventoryItem workspaceId={workspaceId} returnTo={`/projects/${projectId}`}
      canRegister canInitialize={false} preferredUnit={material.unit} initialName={material.name} estimateHint={hint} onMatch={matchItem} />
  );

  return (
    <form className="mt-2 grid min-w-52 gap-2 text-xs font-normal" onSubmit={match}>
      <label className="grid gap-1">Search inventory
        <input type="search" value={search} maxLength={100} disabled={saving}
          className="rounded-lg border border-[#416D91] bg-[#0B2036] px-2 py-1.5"
          onChange={event => { setSearch(event.target.value); setLoading(true); setItemId(""); setError(""); }} />
      </label>
      <label className="grid gap-1">Item in {material.unit}
        <select value={itemId} disabled={loading || saving || options.length === 0}
          className="w-full rounded-lg border border-[#416D91] bg-[#0B2036] px-2 py-1.5"
          onChange={event => setItemId(event.target.value)}>
          <option value="">{loading ? "Looking up inventory…" : options.length ? "Choose an item" : "No compatible items found"}</option>
          {options.map(item => <option key={item.id} value={item.id}>{item.reused?"Previously matched · ":""}{item.reference} · {item.sku?item.sku+" · ":""}{item.name} ({item.unit}){item.stockLocation ? " · " + item.stockLocation : ""}</option>)}
        </select>
      </label>
      {hasMore && !loading && <p>Refine your search to see more matches.</p>}
      {error && <p role="alert" className="text-rose-200">{error}</p>}
      {options.length > 0 && <button type="submit" className={button} disabled={!itemId || loading || saving}>{saving ? "Matching…" : "Save inventory match"}</button>}
      {!loading && !error && (
        <>
          <p>Search by item name, SKU, reference or stock location. Results include active live items in this unit.</p>
          <button type="button" className={button} disabled={saving} onClick={() => setCreating(true)}>Create matching item</button>
        </>
      )}
    </form>
  );
}

export default function ProjectMaterials({ workspaceId, projectId, canManage, pullOnly = false, onMakerPull }: {
  workspaceId: string;
  projectId: string;
  canManage: boolean;
  pullOnly?: boolean;
  onMakerPull?: () => void;
}) {
  const [notice, setNotice] = useState("");
  const [plan, setPlan] = useState<MaterialPlan | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState<string | null>(null);
  const [reserving, setReserving] = useState<string | null>(null);
  const [issuing, setIssuing] = useState<string | null>(null);
  const [returning, setReturning] = useState<string | null>(null);
  const [releasing, setReleasing] = useState<string | null>(null);
  const [releaseProblem, setReleaseProblem] = useState("");

  function refresh() {
    setEditing(null);
    setReserving(null);
    setIssuing(null);
    setReturning(null);
    setReleaseProblem("");
    setError("");
    setPlan(null);
    setAttempt(count => count + 1);
  }

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ workspaceId, projectId });

    async function load() {
      try {
        const response = await fetch(endpoint + "?" + query, {
          signal: controller.signal, cache: "no-store",
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not load materials.");
        if (!controller.signal.aborted) {
          setPlan(result);
          setError("");
        }
      } catch (problem) {
        if (!controller.signal.aborted) setError(problem instanceof Error ? problem.message : "Could not load materials.");
      }
    }

    void load();
    return () => controller.abort();
  }, [workspaceId, projectId, attempt]);

  async function release(id: string) {
    if (releasing) return;
    setReleasing(id);
    setReleaseProblem("");
    try {
      await changeReservation({ action: "release", workspaceId, projectId, requestId: id });
      refresh();
    } catch (error) {
      setReleaseProblem(error instanceof Error ? error.message : "Could not remove the reservation.");
    } finally {
      setReleasing(null);
    }
  }

  return (
    <section aria-labelledby="project-materials-heading" className="space-y-4 rounded-xl border border-[#355979] bg-[#10263E] p-4 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 id="project-materials-heading" className="font-semibold">{pullOnly ? "Reserved materials" : "Materials"}</h3>
          <p className="mt-1 text-[#A7C4DC]">{pullOnly ? "Record stock pulled for this job or return unused stock to its storage location." : "Requirements from awarded revisions. Available stock excludes reservations across the workspace."}</p>
        </div>
        <button type="button" className={button}
          onClick={refresh}>
          Refresh materials
        </button>
      </div>

      {notice && <p role="status" className="text-emerald-200">{notice}</p>}
      {error && <p role="alert" className="text-rose-200">{error}</p>}
      {!error && !plan && <p role="status">Loading project materials…</p>}
      {!pullOnly && plan?.materials.length === 0 && (
        <p className="text-[#A7C4DC]">{plan.awardCount ? "No material lines in the awarded revisions." : "Record an estimate award to see its material requirements."}</p>
      )}
      {!pullOnly && !!plan?.materials.length && (
        <div className="overflow-x-auto rounded-lg border border-[#284663]">
          <table className="w-full min-w-[900px] text-left">
            <thead className="bg-[#142E49] text-[#A7C4DC]">
              <tr>
                {["Material", "Required", "On hand", "Reserved for this job", "Issued", "Returned", "Net issued", "Available", "Stock shortfall", "Award source"].map(label =>
                  <th key={label} scope="col" className="px-3 py-2">{label}</th>)}
              </tr>
            </thead>
            <tbody>
              {plan.materials.map(material => (
                <tr key={material.key} className="border-t border-[#284663] align-top">
                  <th scope="row" className="px-3 py-3 text-left">
                    {material.name}
                    {material.stockLocation && <span className="mt-1 block text-xs font-normal text-[#A7C4DC]">{material.stockLocation}</span>}
                    {canManage && material.status==="matched" && <MatchedPrice key={material.key} workspaceId={workspaceId} itemId={material.key} name={material.name}/>}
                    {material.status !== "matched" && <p className="mt-1 text-xs font-medium text-amber-200">
                      {material.status === "unit_mismatch" ? "Check inventory unit" : "Needs inventory match"}
                    </p>}
                    {canManage && material.available !== null && Number(material.available) > 0 &&
                      Number(material.reserved) + Number(material.netUsed) < Number(material.required) && (
                        <>
                          <button type="button" className="mt-2 text-xs font-medium text-[#93C5FD] underline"
                            aria-expanded={reserving === material.key}
                            onClick={() => setReserving(reserving === material.key ? null : material.key)}>
                            {reserving === material.key ? "Close reservation form" : "Reserve for Project"}
                          </button>
                          {reserving === material.key && <ReserveMaterial workspaceId={workspaceId} projectId={projectId}
                            material={material} onSaved={refresh} />}
                        </>
                      )}
                    {canManage && material.status !== "matched" && (
                      <>
                        <button type="button" className="mt-2 text-xs font-medium text-[#93C5FD] underline"
                          aria-expanded={editing === material.key}
                          onClick={() => setEditing(editing === material.key ? null : material.key)}>
                          {editing === material.key ? "Close match" : "Match inventory item"}
                        </button>
                        {editing === material.key && <MaterialMatcher workspaceId={workspaceId} projectId={projectId}
                          material={material} onSaved={refresh} />}
                      </>
                    )}
                  </th>
                  <td className="px-3 py-3 tabular-nums">{formatQuantity(material.required)} {material.unit}</td>
                  <td className="px-3 py-3 tabular-nums">{material.onHand === null ? "Unknown" : formatQuantity(material.onHand)}</td>
                  <td className="px-3 py-3 tabular-nums">{material.reserved === null ? "Unknown" : formatQuantity(material.reserved)}</td>
                  <td className="px-3 py-3 tabular-nums">{material.issued === null ? "Unknown" : formatQuantity(material.issued)}</td>
                  <td className="px-3 py-3 tabular-nums">{material.returned === null ? "Unknown" : formatQuantity(material.returned)}</td>
                  <td className="px-3 py-3 tabular-nums">{material.netUsed === null ? "Unknown" : formatQuantity(material.netUsed)}</td>
                  <td className="px-3 py-3 tabular-nums">{material.available === null ? "Unknown" : formatQuantity(material.available)}</td>
                  <td className="px-3 py-3 tabular-nums">{material.shortage === null ? "Unknown" : formatQuantity(material.shortage)}</td>
                  <td className="px-3 py-3 text-xs text-[#A7C4DC]">
                    <ul className="space-y-1">
                      {material.sources.map(source => (
                        <li key={`${source.reference}:${source.revision}:${source.line}`}>
                          {source.reference} · Rev {source.revision} · Line {source.line}
                          {source.group && <span className="block">{source.group} · {source.description}</span>}
                        </li>
                      ))}
                    </ul>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {pullOnly && plan?.reservations.length === 0 && (
        <p className="text-[#A7C4DC]">No reserved stock is waiting to be pulled.</p>
      )}
      {!!plan?.reservations.length && (
        <div className="space-y-2 rounded-lg border border-[#284663] p-3">
          <h4 className="font-semibold">Active reservations</h4>
          {releaseProblem && <p role="alert" className="text-rose-200">{releaseProblem}</p>}
          <ul className="space-y-2">
            {plan.reservations.map(hold => (
              <li key={hold.id} className="flex flex-wrap items-center justify-between gap-2">
                <span>{hold.name} · {formatQuantity(hold.quantity)} {hold.unit} reserved · {hold.location}</span>
                {canManage && (
                  <div className="flex flex-wrap gap-2">
                    <button type="button" className={button} disabled={releasing !== null || !hold.balances.length}
                      aria-expanded={issuing === hold.id} onClick={() => { setNotice(""); setIssuing(issuing === hold.id ? null : hold.id); }}>
                      {issuing === hold.id ? "Close pull form" : "Pull for Production"}
                    </button>
                    {!pullOnly && <button type="button" className={button} disabled={releasing !== null || issuing === hold.id}
                      onClick={() => void release(hold.id)}>{releasing === hold.id ? "Removing reservation…" : "Remove Reservation"}</button>}
                  </div>
                )}
                {issuing === hold.id && <IssueMaterial workspaceId={workspaceId} projectId={projectId}
                  reservation={hold} onSaved={amount => {
                    onMakerPull?.();
                    setNotice(`Issued ${formatQuantity(amount)} ${hold.unit} of ${hold.name}.`);
                    refresh();
                  }} />}
              </li>
            ))}
          </ul>
        </div>
      )}
      {!!plan?.issues.length && (
        <div className="space-y-2 rounded-lg border border-[#284663] p-3">
          <h4 className="font-semibold">Issued to this job</h4>
          <ul className="divide-y divide-[#284663]">
            {plan.issues.map(issue => (
              <li key={issue.id} className="py-3">
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold">{issue.name}</p>
                    <p className="text-[#A7C4DC]">{issue.location} · {issue.batch}</p>
                    <p>{formatQuantity(issue.issued)} {issue.unit} issued · {formatQuantity(issue.returned)} returned · {formatQuantity(issue.returnable)} net issued</p>
                  </div>
                  {canManage && Number(issue.returnable) > 0 && (
                    <button type="button" className={button} disabled={!plan.returnLocations.length}
                      aria-expanded={returning === issue.id} onClick={() => { setNotice(""); setReturning(returning === issue.id ? null : issue.id); }}>
                      {returning === issue.id ? "Close return form" : "Return to Inventory"}
                    </button>
                  )}
                </div>
                {issue.returns.length > 0 && (
                  <ul className="mt-2 space-y-1 text-xs text-[#A7C4DC]">
                    {issue.returns.map(entry => (
                      <li key={entry.id}>{formatQuantity(entry.quantity)} {issue.unit} returned to {entry.location} · {entry.reserved ? "Reserved on return" : "Made available for other jobs on return"}</li>
                    ))}
                  </ul>
                )}
                {returning === issue.id && <ReturnMaterial workspaceId={workspaceId} projectId={projectId}
                  issue={issue} locations={plan.returnLocations} onSaved={message => {
                    setNotice(message);
                    refresh();
                  }} />}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}

// Maker inventory check v1

// Workspace material catalog 063

// Matched material vendor price v1
