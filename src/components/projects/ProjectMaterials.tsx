"use client";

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
  available: string | null;
  locations: { id: string; name: string; available: string }[];
  status: "matched" | "needs_match" | "unit_mismatch";
  sources: MaterialSource[];
};
type MaterialSource = { estimateId: string; reference: string; revision: string; line: string; description: string; group: string | null };
type InventoryOption = { id: string; name: string; reference: string; unit: string; stockLocation: string | null };
type Reservation = { id: string; itemId: string; name: string; location: string; quantity: string };
type MaterialPlan = { awardCount: number; materials: Material[]; reservations: Reservation[] };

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
  if (!response.ok) throw new Error(result.error || "Could not update the reservation.");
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

function MaterialMatcher({ workspaceId, projectId, material, onSaved }: {
  workspaceId: string;
  projectId: string;
  material: Material;
  onSaved: () => void;
}) {
  const [search, setSearch] = useState(material.name.slice(0, 100));
  const [creating, setCreating] = useState(false);
  const [options, setOptions] = useState<InventoryOption[]>([]);
  const [hasMore, setHasMore] = useState(false);
  const [itemId, setItemId] = useState("");
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    const controller = new AbortController();
    const query = new URLSearchParams({ workspaceId, projectId, matchUnit: material.unit, search });

    async function load() {
      try {
        const response = await fetch(endpoint + "?" + query, { signal: controller.signal, cache: "no-store" });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not load inventory items.");
        if (!controller.signal.aborted) {
          setOptions(result.options);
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
  }, [workspaceId, projectId, material.unit, search]);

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
      canRegister canInitialize={false} preferredUnit={material.unit} initialName={material.name} onMatch={matchItem} />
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
          {options.map(item => <option key={item.id} value={item.id}>{item.reference} · {item.name} ({item.unit}){item.stockLocation ? " · " + item.stockLocation : ""}</option>)}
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

export default function ProjectMaterials({ workspaceId, projectId, canManage }: {
  workspaceId: string;
  projectId: string;
  canManage: boolean;
}) {
  const [plan, setPlan] = useState<MaterialPlan | null>(null);
  const [error, setError] = useState("");
  const [attempt, setAttempt] = useState(0);
  const [editing, setEditing] = useState<string | null>(null);
  const [reserving, setReserving] = useState<string | null>(null);
  const [releasing, setReleasing] = useState<string | null>(null);
  const [releaseProblem, setReleaseProblem] = useState("");

  function refresh() {
    setEditing(null);
    setReserving(null);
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
      setReleaseProblem(error instanceof Error ? error.message : "Could not release the reservation.");
    } finally {
      setReleasing(null);
    }
  }

  return (
    <section aria-labelledby="project-materials-heading" className="space-y-4 rounded-xl border border-[#355979] bg-[#10263E] p-4 text-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 id="project-materials-heading" className="font-semibold">Materials</h3>
          <p className="mt-1 text-[#A7C4DC]">Requirements from awarded revisions. Available stock excludes reservations across the workspace.</p>
        </div>
        <button type="button" className={button}
          onClick={refresh}>
          Refresh materials
        </button>
      </div>

      {error && <p role="alert" className="text-rose-200">{error}</p>}
      {!error && !plan && <p role="status">Loading project materials…</p>}
      {plan?.materials.length === 0 && (
        <p className="text-[#A7C4DC]">{plan.awardCount ? "No material lines in the awarded revisions." : "Record an estimate award to see its material requirements."}</p>
      )}
      {!!plan?.materials.length && (
        <div className="overflow-x-auto rounded-lg border border-[#284663]">
          <table className="w-full min-w-[660px] text-left">
            <thead className="bg-[#142E49] text-[#A7C4DC]">
              <tr>
                {["Material", "Required", "On hand", "Reserved for this job", "Available", "Stock shortfall", "Award source"].map(label =>
                  <th key={label} scope="col" className="px-3 py-2">{label}</th>)}
              </tr>
            </thead>
            <tbody>
              {plan.materials.map(material => (
                <tr key={material.key} className="border-t border-[#284663] align-top">
                  <th scope="row" className="px-3 py-3 text-left">
                    {material.name}
                    {material.stockLocation && <span className="mt-1 block text-xs font-normal text-[#A7C4DC]">{material.stockLocation}</span>}
                    {material.status !== "matched" && <p className="mt-1 text-xs font-medium text-amber-200">
                      {material.status === "unit_mismatch" ? "Check inventory unit" : "Needs inventory match"}
                    </p>}
                    {canManage && material.available !== null && Number(material.available) > 0 &&
                      Number(material.reserved) < Number(material.required) && (
                        <>
                          <button type="button" className="mt-2 text-xs font-medium text-[#93C5FD] underline"
                            aria-expanded={reserving === material.key}
                            onClick={() => setReserving(reserving === material.key ? null : material.key)}>
                            {reserving === material.key ? "Close reservation" : "Reserve"}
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
      {!!plan?.reservations.length && (
        <div className="space-y-2 rounded-lg border border-[#284663] p-3">
          <h4 className="font-semibold">Active reservations</h4>
          {releaseProblem && <p role="alert" className="text-rose-200">{releaseProblem}</p>}
          <ul className="space-y-2">
            {plan.reservations.map(hold => (
              <li key={hold.id} className="flex flex-wrap items-center justify-between gap-2">
                <span>{hold.name} · {formatQuantity(hold.quantity)} reserved · {hold.location}</span>
                {canManage && <button type="button" className={button} disabled={releasing !== null}
                  onClick={() => void release(hold.id)}>{releasing === hold.id ? "Releasing…" : "Release"}</button>}
              </li>
            ))}
          </ul>
        </div>
      )}
    </section>
  );
}
