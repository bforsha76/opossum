"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";

import {
  describeHardwoodMaterial, hardwoodCuts, hardwoodGrades, hardwoodLocations,
  hardwoodSpecies, hardwoodStockLocation, hardwoodThicknesses, readHardwoodDescription,
} from "./hardwood";

type Option = { id: string; name: string; code?: string };
type Setup = { categories: Option[]; units: Option[]; locations: Option[] };
type Item = { name?: string; stockLocation: string; sku: string; itemId: string; referenceNumber: string; openingQuantity: string | number };

const emptyHardwood = { thickness: "", grade: "", cut: "", species: "", customSpecies: "" };

const endpoint = "/api/inventory/registration";
const field = "mt-1 w-full rounded-lg border border-[#416D91] bg-[#08182B] px-3 py-2 text-[#E8F2FF]";
const button = "rounded-xl bg-[#D88748] px-4 py-2 font-semibold text-[#091B30] disabled:opacity-50";

export default function RegisterInventoryItem({ workspaceId, returnTo, canRegister, canInitialize, preferredUnit, initialName = "", estimateHint, onMatch }: {
  workspaceId: string;
  returnTo: string;
  canRegister: boolean;
  canInitialize: boolean;
  preferredUnit: string;
  initialName?: string; estimateHint?: {sku:string;category:string;cost:string};
  onMatch?: (itemId: string) => Promise<void>;
}) {
  const [setup, setSetup] = useState<Setup | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [recordOpening, setRecordOpening] = useState(false);
  const [name, setName] = useState(initialName);
  const [hardwood, setHardwood] = useState(() => readHardwoodDescription(initialName) ?? emptyHardwood);
  const [isHardwood, setIsHardwood] = useState(() => Boolean(onMatch && hardwood.thickness));
  const [stockLocationId, setStockLocationId] = useState("");
  const [saved, setSaved] = useState<Item | null>(null);
  const request = useRef<{ payload: string; id: string } | null>(null);

  useEffect(() => {
    if (!canRegister) return;
    const controller = new AbortController();
    async function load() {
      try {
        const query = new URLSearchParams({ workspaceId });
        const response = await fetch(endpoint + "?" + query, { signal: controller.signal, cache: "no-store" });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || "Could not load inventory setup.");
        if (!controller.signal.aborted) setSetup(data);
      } catch (error) {
        if (!controller.signal.aborted) setProblem(error instanceof Error ? error.message : "Could not load inventory setup.");
      }
    }
    void load();
    return () => controller.abort();
  }, [workspaceId, canRegister, attempt]);

  async function post(body: object) {
    const response = await fetch(endpoint, {
      method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || "Could not save to live inventory.");
    return data;
  }

  async function setupInventory(action: "initialize" | "prepareHardwoodLocations") {
    if (busy) return;
    setBusy(true);
    setProblem("");
    try {
      await post({ workspaceId, action });
      setAttempt(value => value + 1);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Could not complete inventory setup.");
    } finally {
      setBusy(false);
    }
  }

  async function matchSavedItem(item: Item) {
    try {
      await onMatch?.(item.itemId);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "The item was registered. Retry to save the project match.");
    }
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const data = new FormData(event.currentTarget);
    const payload = {
      workspaceId, name: name.trim(), sku: String(data.get("sku") ?? "").trim(), categoryId: data.get("categoryId"),
      unitId: data.get("unitId"), unitCost: String(data.get("unitCost") || "0"),
      openingQuantity: recordOpening ? String(data.get("openingQuantity")) : "0",
      stockLocationId: data.get("stockLocationId"),
      countConfirmed: recordOpening && data.has("countConfirmed"),
      ...(isHardwood ? { hardwood } : {}),
    };
    const fingerprint = JSON.stringify(payload);
    if (request.current?.payload !== fingerprint) request.current = { payload: fingerprint, id: crypto.randomUUID() };

    setBusy(true);
    setProblem("");
    try {
      const result = await post({ ...payload, requestId: request.current.id });
      setSaved(result.item);
      if (onMatch) await matchSavedItem(result.item);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Could not register the item.");
    } finally {
      setBusy(false);
    }
  }

  const locations = setup?.locations ?? [];
  const hardwoodOptions = locations.filter(option => hardwoodStockLocation(option.code));
  const availableLocations = isHardwood ? hardwoodOptions : locations;
  const selectedLocation = availableLocations.find(option => option.id === stockLocationId)
    ?? (availableLocations.length === 1 ? availableLocations[0] : undefined);
  const preview = isHardwood ? describeHardwoodMaterial(hardwood, name) : null;
  const hasAllHardwoodLocations = hardwoodLocations.every(location =>
    hardwoodOptions.some(option => hardwoodStockLocation(option.code)?.letter === location.letter)
  );
  const ready = Boolean(setup?.categories.length && setup.units.length);
  const normalizeUnit = (value: string) => value.trim().toLowerCase().replace(/\s+/g, " ");
  const unit = normalizeUnit(preferredUnit);
  const preferred = setup?.units.find(option => [option.name, option.code].some(value => value && normalizeUnit(value) === unit));
  function retryMatch(item: Item) {
    setProblem("");
    setBusy(true);
    void matchSavedItem(item).finally(() => setBusy(false));
  }
  return (
    <div className={onMatch ? "mt-3 space-y-3 text-[#E8F2FF]" : "mx-auto max-w-2xl space-y-5 p-6 text-[#E8F2FF]"}>
      {!onMatch && <>
        <Link href={returnTo} className="text-[#93C5FD] underline">{returnTo === "/inventory" ? "Back to Inventory" : "Back to project"}</Link>
        <h1 className="text-2xl font-semibold">Add live inventory item</h1>
        <p className="text-sm text-[#A7C4DC]">Live items can be matched to awarded project materials. Enter opening stock only if you’ve verified the physical count.</p>
      </>}
      {problem && <p role="alert" className="text-rose-200">{problem}</p>}
      {!canRegister && <p>Ask a workspace owner or admin to register this item.</p>}
      {canRegister && !setup && !problem && <p role="status">Loading categories, units and locations…</p>}
      {setup && !ready && <div className="space-y-3 rounded-xl border border-[#355979] p-4">
        <p>Live inventory needs categories and units before you can register an item.</p>
        {canInitialize ? <button type="button" className={button} disabled={busy} onClick={() => void setupInventory("initialize")}>Initialize live inventory</button> :
          onMatch ? <Link href="/inventory/register" className="text-[#93C5FD] underline">Open live inventory setup</Link> :
          <p>Ask the workspace owner to initialize live inventory.</p>}
      </div>}
      {saved && <div className="space-y-3 rounded-xl border border-[#355979] p-4" role="status">
        <p><strong>{saved.name ?? name}</strong> was registered as {saved.referenceNumber} with opening stock of {saved.openingQuantity}. SKU <strong>{saved.sku}</strong> · {saved.stockLocation}.</p>
        {onMatch ? <button type="button" className={button} disabled={busy} onClick={() => retryMatch(saved)}>
          {busy ? "Matching…" : "Retry match"}
        </button> :
          <Link href={returnTo} className="text-[#93C5FD] underline">{returnTo === "/inventory" ? "Return to Inventory" : "Return to match project materials"}</Link>}
      </div>}
      {setup && ready && onMatch && !preferred && <p role="alert">Live Inventory has no active unit matching “{preferredUnit}”. Set up that unit before registering this material.</p>}
      {setup && ready && !saved && (!onMatch || preferred) && (
        <form onSubmit={submit} className="space-y-4 rounded-xl border border-[#355979] bg-[#10263E] p-5">
          <fieldset disabled={busy} className="grid gap-4 sm:grid-cols-2">
            <label className="sm:col-span-2">Item type
              <select className={field} value={isHardwood ? "hardwood" : "standard"} onChange={event => setIsHardwood(event.target.value === "hardwood")}>
                <option value="standard">Standard inventory item</option>
                <option value="hardwood">Hardwood lumber</option>
              </select>
            </label>
            {isHardwood ? <>
              <label>Wood species<select className={field} required value={hardwood.species}
                onChange={event => setHardwood({ ...hardwood, species: event.target.value })}>
                <option value="" disabled>Choose species</option>
                {hardwoodSpecies.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
                <option value="other">Other (type a species)</option>
              </select></label>
              {hardwood.species === "other" && <label>Custom species
                <input className={field} required maxLength={80} value={hardwood.customSpecies}
                  onChange={event => setHardwood({ ...hardwood, customSpecies: event.target.value })} />
              </label>}
              <label>Raw thickness<select className={field} required value={hardwood.thickness}
                onChange={event => setHardwood({ ...hardwood, thickness: event.target.value })}>
                <option value="" disabled>Choose thickness</option>
                {hardwoodThicknesses.map(value => <option key={value}>{value}</option>)}
              </select></label>
              <label>Grade<select className={field} required value={hardwood.grade}
                onChange={event => setHardwood({ ...hardwood, grade: event.target.value })}>
                <option value="" disabled>Choose grade</option>
                {hardwoodGrades.map(({ code, label }) => <option key={code} value={code}>{label}</option>)}
              </select></label>
              <label>Cut<select className={field} required value={hardwood.cut}
                onChange={event => setHardwood({ ...hardwood, cut: event.target.value })}>
                <option value="" disabled>Choose cut</option>
                {hardwoodCuts.map(({ code, label }) => <option key={code} value={code}>{label}</option>)}
              </select></label>
            </> : null}
            <label>{isHardwood ? "Item name override (optional)" : "Name"}
              <input className={field} required={!isHardwood} maxLength={200} value={name}
                placeholder={isHardwood ? preview?.description || "Generated from selections" : undefined}
                onChange={event => setName(event.target.value)} />
            </label>
            {!isHardwood && <label>SKU (auto-assigned if blank)<input name="sku" defaultValue={estimateHint?.sku??""} maxLength={80} className={field} /></label>}
            <label>Category<select name="categoryId" className={field} required defaultValue={setup.categories.find(c=>c.name.trim().toLowerCase()===estimateHint?.category.trim().toLowerCase())?.id??(setup.categories.length === 1 ? setup.categories[0].id : "")}>
              <option value="" disabled>Choose category</option>
              {setup.categories.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
            </select></label>
            {onMatch && preferred ? (
              <p>Unit <strong>{preferred.name}</strong><input type="hidden" name="unitId" value={preferred.id} /></p>
            ) : <label>Unit<select name="unitId" className={field} required defaultValue={preferred?.id ?? ""}>
              <option value="" disabled>Choose unit</option>
              {setup.units.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
            </select></label>}
            <label>Unit cost (USD, optional)<input name="unitCost" defaultValue={estimateHint?.cost??""} className={field} type="number" min="0" step="0.01" placeholder="0.00" /></label>
            <label>Stock location<select name="stockLocationId" className={field} required value={selectedLocation?.id ?? ""}
              onChange={event => setStockLocationId(event.target.value)}>
              <option value="" disabled>Choose location</option>
              {availableLocations.map(option => <option key={option.id} value={option.id}>{option.name}</option>)}
            </select></label>
            {isHardwood && !hasAllHardwoodLocations && <div className="sm:col-span-2">
              <button type="button" className={button} onClick={() => void setupInventory("prepareHardwoodLocations")}>
                Set up Locations A–D
              </button>
            </div>}
            {isHardwood && <dl className="grid gap-2 rounded-lg border border-[#355979] p-3 sm:col-span-2 sm:grid-cols-2">
              <div><dt>Generated description</dt><dd className="font-semibold">{preview?.description ?? "Complete the hardwood selections"}</dd></div>
              <div><dt>Generated SKU</dt><dd className="break-all font-mono">{preview?.sku ?? "—"}</dd></div>
            </dl>}
            <label className="flex items-center gap-2 self-end py-2">
              <input type="checkbox" disabled={!availableLocations.length} checked={recordOpening}
                onChange={event => setRecordOpening(event.target.checked)} /> Enter opening stock
            </label>
            {!isHardwood && !availableLocations.length && <p className="text-sm text-[#A7C4DC]">Set up an active stock location before registering an item.</p>}
            {recordOpening && <>
              <label>Opening quantity<input name="openingQuantity" className={field} type="number" step="0.000001" min="0.000001" required /></label>
              <label className="flex items-center gap-2 sm:col-span-2">
                <input type="checkbox" name="countConfirmed" required /> I verified this opening count.
              </label>
            </>}
          </fieldset>
          <button type="submit" className={button} disabled={busy || !availableLocations.length || (isHardwood && !preview)}>{busy ? "Saving…" : onMatch ? "Create and match" : "Register item"}</button>
        </form>
      )}
    </div>
  );
}

// Workspace material catalog 063
