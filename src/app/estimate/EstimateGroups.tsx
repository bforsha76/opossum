"use client";

import { useEffect, useRef, useState } from "react";
import type { EstimateLine, CatalogItem, ShopProcess, LaborSettings } from "./EstimatesClient";

export type GroupKind = "labor" | "material";
type Part = { ref: string; label: string; unit: string; qty: string };
export type Trade = "woodworking" | "metalwork";
export type Recipe = { trade: Trade; diningSize?: Size; id: string; name: string; kind: GroupKind; parts: Part[] };
export type Size = { width: number; length: number; thickness: number };
const title = 'Wood Dining Top 36" x 72"-42" x 76"';
const defaultSize: Size = { width: 36, length: 72, thickness: 1.5 };
const field = "block w-full rounded-lg border border-[#41617c] bg-[#102438] px-3 py-2";
const button = "rounded-lg border border-[#41617c] px-3 py-2 disabled:opacity-50";

export function diningParts(kind: GroupKind, size: Size): Part[] {
  const bf = String(Number((size.width * size.length * size.thickness / 144).toFixed(4)));
  const faces = String(Number((2 * size.width * size.length / 144).toFixed(4)));
  if (kind === "material") return [
    { ref: "", label: "Top lumber", unit: "board ft", qty: bf },
    { ref: "", label: "Wood glue", unit: "", qty: "" },
    { ref: "", label: "Finish", unit: "", qty: "" },
  ];
  return [
    { ref: "Rough milling", unit: "board ft", qty: bf },
    { ref: "Solid-wood cutting", unit: "board ft", qty: bf },
    { ref: "Glue-up and clamping", unit: "glue-ups", qty: "1" },
    { ref: "Sanding", unit: "sq ft", qty: faces },
    { ref: "Finishing", unit: "sq ft", qty: faces },
  ].map(part => ({ ...part, label: part.ref }));
}

export const diningGroups: Recipe[] = (["labor", "material"] as const).map(kind => ({
  trade: "woodworking", id: "dining-" + kind, name: title, kind, parts: diningParts(kind, defaultSize),
}));

export function CreateMaterialButton({ onClick }: { onClick: () => void }) {
  return <button type="button" className={button} onClick={onClick}>Create Material</button>;
}

export function GroupBreakdown({ line }: { line: EstimateLine }) {
  if (!line.group) return null;
  const { size, parts } = line.group;
  return <details className="mt-1 text-sm"><summary className="cursor-pointer">Group breakdown ({parts.length})</summary>
    {size && <p>{size.width} × {size.length} × {size.thickness} in</p>}
    <ul className="mt-1 space-y-1">{parts.map((p, i) => <li key={i}>
      {p.description} · {p.shopProcess ? `${p.workQuantity} ${p.workUnit} · ` : ""}
      {p.quantity} {p.unit} × ${p.unitCost} = ${p.extendedCost}
    </li>)}</ul></details>;
}

export function GroupWindow({ kind, trade, recipe, workspaceId, catalog, processes, settings, onCreateMaterial, onClose, onSaved, onAdd }: {
  kind: GroupKind; trade: Trade; recipe?: Recipe; workspaceId: string; catalog: CatalogItem[]; processes: ShopProcess[];
  settings: LaborSettings | null; onCreateMaterial: () => void; onClose: () => void; onSaved: (group: Recipe) => void; onAdd: (line: EstimateLine, template?: Recipe) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const creating = !recipe;
  const [groupTrade, setGroupTrade] = useState<Trade>(trade);
  const dining = !!recipe?.diningSize || recipe?.id === "dining-" + kind;
  const [rememberDining, setRememberDining] = useState(false);
  const [name, setName] = useState(recipe?.name ?? "");
  const [size, setSize] = useState(recipe?.diningSize ?? defaultSize);
  const blank = { ref: "", label: "", unit: "", qty: "1" };
  const [parts, setParts] = useState<Part[]>(recipe?.parts ?? [blank]);
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => { const d = dialog.current; d?.showModal(); return () => d?.close(); }, []);
  const options = kind === "labor" ? processes.map(p => ({ ref: p.name, label: p.name, unit: p.unit })) :
    catalog.map(m => ({ ref: m.id, label: m.name, unit: m.unit }));
  function change(i: number, patch: Partial<Part>) {
    setParts(previous => previous.map((p, n) => n === i ? { ...p, ...patch } : p));
  }
  function resize(next: Size) {
    setSize(next);
    const defaults = diningParts(kind, next);
    setParts(previous => previous.map((p, i) =>
      (kind === "labor" && ["Rough milling", "Solid-wood cutting", "Sanding", "Finishing"].includes(p.ref))
        ? { ...p, qty: defaults.find(d => d.ref === p.ref)!.qty }
        : kind === "material" && i === 0 ? { ...p, qty: defaults[0].qty } : p));
  }
  async function submit() {
    if (busy) return;
    setBusy(true); setProblem("");
    try {
      const groupName = name.trim();
      if (!groupName || !parts.length) throw new Error("Enter a group name and at least one component.");
      const chosen = parts.map(p => {
        const option = options.find(o => o.ref === p.ref);
        if (!option || option.unit !== p.unit) throw new Error("Select an available item and check the unit on every component.");
        if (!/^\d{1,7}(?:\.\d{1,4})?$/.test(p.qty) || Number(p.qty) <= 0 || Number(p.qty) > 1000000)
          throw new Error("Enter a positive quantity for every component (up to four decimal places).");
        return { ...option, qty: p.qty };
      });
      const components = chosen.map(p => kind === "labor"
        ? { category: kind, description: p.label, shopProcess: p.ref, workQuantity: p.qty, workUnit: p.unit,
            unit: "hr", laborProfileVersion: settings?.version }
        : { category: kind, description: p.label, quantity: p.qty, unit: p.unit,
            unitCost: catalog.find(m => m.id === p.ref)!.unitCost.toFixed(2), sourceInventoryItemId: catalog.find(m => m.id === p.ref)?.liveId ?? p.ref, sourceInventoryName: p.label });
      const body = creating ? { workspaceId, name: groupName, kind, trade: groupTrade, parts: chosen } :
        { workspaceId, rememberDining, line: { category: kind, description: groupName, unit: "group", group: { parts: components, size: dining ? size : null } } };
      const response = await fetch("/api/estimates?view=" + (creating ? "groups" : "priceGroup"), {
        method: "PUT", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
      });
      const data = await response.json();
      if (!response.ok || data.workspaceId !== workspaceId) throw new Error(data.error || "Could not save this group.");
      if (creating) onSaved(data.template);
      else onAdd({ ...data.line, id: crypto.randomUUID(), quantity: String(data.line.quantity) }, data.template);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Could not save the group.");
      setBusy(false);
    }
  }
  return <dialog ref={dialog} aria-labelledby="estimate-group-title" onCancel={e => { e.preventDefault(); if (!busy) onClose(); }}
    className="fixed inset-0 m-auto max-h-[90dvh] w-[min(48rem,96vw)] overflow-auto rounded-xl border border-[#41617c] bg-[#0b2036] p-5 text-white backdrop:bg-black/70">
    <h2 id="estimate-group-title" className="mb-4 text-xl font-semibold">{creating ? "Create" : "Add"} {kind === "labor" ? "Labor" : "Material"} Group</h2>
    <form className="space-y-4" onSubmit={e => { e.preventDefault(); void submit(); }}>
      <label className="block">Group name<input required maxLength={200} className={field} value={name} disabled={busy || !creating} onChange={e => setName(e.target.value)} /></label>
      {creating && <label className="block">Trade<select className={field} value={groupTrade} disabled={busy}
        onChange={e => setGroupTrade(e.target.value === "metalwork" ? "metalwork" : "woodworking")}>
        <option value="woodworking">Woodworking</option><option value="metalwork">Metalwork</option>
      </select></label>}
      {dining && <fieldset className="space-y-2" disabled={busy}><legend>Finished top dimensions (inches)</legend>
        <div className="grid grid-cols-3 gap-2">{(["width","length","thickness"] as const).map((key,i) =>
          <label key={key} className="capitalize">{key}<input type="number" required step="any" min={[36,72,1.5][i]} max={[42,76,1.75][i]}
            value={size[key] || ""} className={field} onChange={e => resize({ ...size, [key]: Number(e.target.value) })} /></label>)}</div>
        <p className="text-sm text-[#abc3d8]">{kind === "labor" ? "Milling and cutting use finished board feet. Sanding and finishing include both faces." :
          "Lumber starts at finished board feet. Adjust for waste and enter glue and finish quantities in the selected inventory units."}</p>
      </fieldset>}
      {kind === "material" && <CreateMaterialButton onClick={onCreateMaterial} />}
      <fieldset disabled={busy} className="space-y-3"><legend>Components</legend>
        {parts.map((p,i) => {
          const lumber = dining && kind === "material" && i === 0;
          const available = lumber ? options.filter(o => o.unit.toLowerCase() === "board ft") : options;
          return <div key={i} className="grid gap-2 rounded-lg border border-[#355979] p-2 sm:grid-cols-[2fr_1fr_auto]">
            <label>{dining && kind === "material" ? ["Top lumber","Wood glue","Finish"][i] : `Component ${i+1}`}
              <select className={field} required value={p.ref} disabled={dining && kind === "labor"} onChange={e => {
                const option = options.find(o => o.ref === e.target.value);
                change(i, option ?? { ref: "", unit: "", label: "" });
              }}><option value="">Select {kind === "labor" ? "process" : "material"}</option>
                {available.map(o => <option key={o.ref} value={o.ref}>{o.label} · {o.unit}{kind==="material" && " · "+(catalog.find(m=>m.id===o.ref)?.sku||"No SKU")}</option>)}</select></label>
            <label>Quantity {p.unit && `(${p.unit})`}<input required className={field} type="number" min="0.0001" max="1000000" step="0.0001"
              value={p.qty} onChange={e => change(i, { qty:e.target.value })} /></label>
            {creating && <button type="button" className={button} disabled={parts.length === 1} onClick={() => setParts(parts.filter((_,n) => n!==i))}>Remove</button>}
          </div>;
        })}
        {creating && <button type="button" className={button} disabled={parts.length >= 100} onClick={() => setParts([...parts, { ...blank }])}>Add component</button>}
      </fieldset>
      {dining && kind === "material" && !recipe?.diningSize && <label className="flex gap-2">
        <input type="checkbox" checked={rememberDining} onChange={e => setRememberDining(e.target.checked)} />
        Remember these dining-top material selections and quantities for this workspace
      </label>}
      {problem && <p role="alert" className="text-rose-200">{problem}</p>}
      <div className="flex gap-3"><button disabled={busy} type="submit" className={button}>{busy ? "Saving…" : creating ? "Save group" : "Add as one line"}</button>
        <button disabled={busy} type="button" className={button} onClick={onClose}>Cancel</button></div>
    </form>
  </dialog>;
}
