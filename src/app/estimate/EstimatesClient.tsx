"use client";

import { CreateMaterialButton, diningGroups, GroupBreakdown, GroupWindow } from "./EstimateGroups";
import type { GroupKind, Recipe, Size, Trade } from "./EstimateGroups";
import { MaterialEntryWindow } from "./MaterialEntryWindow";
import { RecordEstimateAward } from "@/components/EstimateAward";
import { openEstimatePrint } from "./printEstimate";
import { Fragment, useEffect, useMemo, useRef, useState } from "react";

import {
  ActionButton,
  MetricCard,
  ModuleHeader,
  ModulePage,
  Panel,
  StatusBadge,
} from "@/components/ui/OpossumUI";
import { getModuleDefinition } from "@/lib/config/modules";

const definition = getModuleDefinition("estimate");
const inventoryStorageKey = "opossum-inventory-v1";
const inputClass =
  "w-full rounded-lg border border-[#315574] bg-[#08182B] px-3 py-2.5 text-sm text-[#E8F2FF] outline-none focus:border-[#20A66A] disabled:opacity-50";

type CostCategory = "material" | "labor" | "equipment" | "other";
type Project = {
  id: string;
  name: string;
  reference_number: string;
  status: string;
  lifecycle_status: string;
};
export type CatalogItem = {
  id: string;
  name: string;
  sku: string;
  quantity: number;
  unit: string;
  unitCost: number;
};
export type ShopProcess = { name: string; unit: string };
export type LaborSettings = { customProcesses: ShopProcess[]; version: string; hourlyRate: string; minutes: Record<string, string> };

async function readLaborSettings(workspaceId: string, signal?: AbortSignal): Promise<LaborSettings> {
  const query = new URLSearchParams({ workspaceId, view: "laborSettings" });
  const response = await fetch(`/api/estimates?${query}`, { cache: "no-store", credentials: "same-origin", signal });
  const data = await response.json();
  if (!response.ok || data.workspaceId !== workspaceId || !data.laborSettings) {
    throw new Error(data.error ?? "Unable to load labor settings.");
  }
  return data.laborSettings;
}

export type EstimateLine = {
  group?: { parts: EstimateLine[]; size: Size | null } | null;
  laborProfileVersion?: string | null;
  minutesPerUnit?: string | null;
  shopProcess?: string | null;
  workQuantity?: string | null;
  workUnit?: string | null;
  id: string;
  category: CostCategory;
  description: string;
  sourceInventoryItemId: string | null;
  sourceInventoryName: string | null;
  quantity: string;
  unit: string;
  unitCost: string;
  extendedCost?: string;
};
export type Estimate = {
  id: string;
  reference_number: string;
  projectId: string | null;
  projectName: string | null;
  projectReference: string | null;
  title: string;
  description: string | null;
  status: "draft" | "reviewed";
  overheadPercent: string;
  markupPercent: string;
  directCost: string;
  overheadCost: string;
  totalCost: string;
  estimatedProfit: string;
  estimatedPrice: string;
  estimatedMarginPercent: string;
  revision: string;
  createdAt: string;
  updatedAt: string;
  lines: EstimateLine[];
};

function decimalToScaled(value: string, places: number): bigint {
  const trimmed = value.trim();
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) return BigInt(0);
  const [whole, fraction = ""] = trimmed.split(".");
  return BigInt(whole) * BigInt(10) ** BigInt(places) +
    BigInt(fraction.slice(0, places).padEnd(places, "0") || "0");
}

function measuredHours(work: string, minutes: string): string {
  if (!/^\d{1,9}(?:\.\d{1,4})?$/.test(work)) return "";
  const amount = decimalToScaled(work, 4);
  if (!amount) return "";
  const rounded = (amount * decimalToScaled(minutes, 4) + BigInt(300000)) / BigInt(600000);
  const ticks = rounded > BigInt(0) ? rounded : BigInt(1);
  return `${ticks / BigInt(10000)}.${String(ticks % BigInt(10000)).padStart(4, "0")}`;
}

function LaborSettingsWindow({ workspaceId, processes, onClose, onSaved }: {
  workspaceId: string; processes: ShopProcess[]; onClose: () => void; onSaved: (settings: LaborSettings) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [draft, setDraft] = useState<LaborSettings | null>(null);
  const [addition, setAddition] = useState<{ name: string; unit: string; minutes: string } | null>(null);
  const [dirty, setDirty] = useState(false);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  useEffect(() => {
    const node = dialog.current;
    const controller = new AbortController();
    node?.showModal();
    readLaborSettings(workspaceId, controller.signal)
      .then(settings => { if (!controller.signal.aborted) setDraft(settings); })
      .catch(error => { if (!controller.signal.aborted) setProblem(error.message); });
    return () => { controller.abort(); node?.close(); };
  }, [workspaceId]);

  function close() {
    if (!busy && ((!dirty && !addition) || window.confirm("Discard unsaved labor settings?"))) onClose();
  }

  async function save() {
    if (!draft || busy) return;
    setBusy(true);
    setProblem("");
    try {
      const response = await fetch("/api/estimates", { method: "PUT", credentials: "same-origin",
        headers: { "Content-Type": "application/json" }, body: JSON.stringify({ workspaceId, ...draft, newProcess: addition }) });
      const data = await response.json();
      if (!response.ok || data.workspaceId !== workspaceId || !data.laborSettings) {
        throw new Error(data.error ?? "Labor settings could not be saved.");
      }
      onSaved(data.laborSettings);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : "Labor settings could not be saved.");
      setBusy(false);
    }
  }

  return (
    <dialog ref={dialog} aria-labelledby="labor-settings-title" onCancel={event => { event.preventDefault(); close(); }}
      className="fixed inset-0 m-auto max-h-[90dvh] w-[min(42rem,95vw)] max-w-none overflow-y-auto rounded-2xl border border-[#315574] bg-[#08182B] p-5 text-[#E8F2FF] backdrop:bg-black/70">
      <div className="flex items-center justify-between gap-3">
        <h2 id="labor-settings-title" className="text-xl font-semibold">Labor Settings</h2>
        <ActionButton type="button" variant="secondary" disabled={busy} onClick={close}>Close</ActionButton>
      </div>
      {problem && <p role="alert" className="mt-3 text-rose-200">{problem}</p>}
      {!draft && !problem && <p role="status">Loading settings…</p>}
      {draft && <form className="mt-4 space-y-4" onSubmit={event => { event.preventDefault(); void save(); }}>
        <p className="text-sm text-[#A7C4DC]">{draft.version === "0" ? "These are starter estimates. Adjust them for your shop. " : ""}Changes apply to newly selected processes in this workspace. Saved quotes keep their rates.</p>
        <label className="block">Shop rate ($ per labor hour)
          <input className={inputClass} type="number" min="0.01" max="9999999.99" step="0.01" required disabled={busy}
            value={draft.hourlyRate} onChange={event => { setDirty(true); setDraft({ ...draft, hourlyRate: event.target.value }); }} />
        </label>
        <fieldset disabled={busy}><legend className="mb-2 font-semibold">Hands-on labor time</legend>
          <div className="grid gap-3 sm:grid-cols-2">{[...processes, ...draft.customProcesses].map(process => (
            <label key={process.name} className="block text-sm">{process.name} <span className="text-[#A7C4DC]">(min / {process.unit})</span>
              <input type="number" min="0.0001" max="99999.9999" step="0.0001" required className={inputClass}
                value={draft.minutes[process.name]} onChange={event => {
                  setDirty(true); setDraft({ ...draft, minutes: { ...draft.minutes, [process.name]: event.target.value } });
                }} />
            </label>
          ))}</div>
        </fieldset>
        {addition ? <fieldset className="space-y-3" disabled={busy}>
          <legend className="font-semibold">New labor process</legend>
          <label className="block">Process preset
            <select className={inputClass} defaultValue="" onChange={e => {
              const option = e.target.selectedOptions[0];
              setAddition({ name: option.value, unit: option.dataset.unit ?? "", minutes: "" });
            }}>
              <option value="">Custom process</option>
              {[["Metal saw cutting","cuts"],["Fit-up and tack welding","joints"],["MIG welding","linear ft"],
                ["TIG welding","linear ft"],["Grinding and deburring","linear ft"],["Metal surface preparation","sq ft"]]
                .map(([name,unit]) => <option key={name} value={name} data-unit={unit}
                  disabled={[...processes, ...draft.customProcesses].some(p => p.name.toLowerCase() === name.toLowerCase())}>{name} · {unit}</option>)}
            </select>
          </label>
          <label className="block">Process name
            <input autoFocus required maxLength={80} className={inputClass} value={addition.name}
              onChange={event => setAddition({ ...addition, name: event.target.value })} />
          </label>
          <label className="block">Measurement unit
            <input required maxLength={40} className={inputClass} value={addition.unit} placeholder="e.g. linear ft"
              onChange={event => setAddition({ ...addition, unit: event.target.value })} />
          </label>
          <label className="block">Minutes per {addition.unit.trim() || "unit"}
            <input required type="number" min="0.0001" max="99999.9999" step="0.0001" className={inputClass} value={addition.minutes}
              onChange={event => setAddition({ ...addition, minutes: event.target.value })} />
          </label>
          <ActionButton type="button" variant="secondary" onClick={() => setAddition(null)}>Cancel addition</ActionButton>
        </fieldset> : <ActionButton type="button" variant="secondary" disabled={busy}
          onClick={() => setAddition({ name: "", unit: "", minutes: "" })}>+ Add Labor Setting</ActionButton>}
        <ActionButton type="submit" variant="primary" disabled={(!dirty && !addition) || busy}>{busy ? "Saving…" : "Save labor settings"}</ActionButton>
      </form>}
    </dialog>
  );
}

function lineCostCents(line: EstimateLine): bigint {
  const quantity = decimalToScaled(line.quantity, 4);
  const unitCostCents = decimalToScaled(line.unitCost, 2);
  return (quantity * unitCostCents + BigInt(5000)) / BigInt(10000);
}

function centsFromDecimal(value: string): bigint {
  return decimalToScaled(value, 2);
}

function moneyFromCents(cents: bigint): string {
  const whole = cents / BigInt(100);
  const fraction = (cents % BigInt(100)).toString().padStart(2, "0");
  return `$${whole.toLocaleString("en-US")}.${fraction}`;
}

function percentFromBasisPoints(basisPoints: bigint): string {
  return `${basisPoints / BigInt(100)}.${(basisPoints % BigInt(100)).toString().padStart(2, "0")}%`;
}

function centsFromPercent(baseCents: bigint, percent: string): bigint {
  const percentHundredths = decimalToScaled(percent, 2);
  return (baseCents * percentHundredths + BigInt(5000)) / BigInt(10000);
}

function lineProblem(line: EstimateLine): string | null {
  if (!line.description.trim()) return "Enter a description or remove this unused line.";
  if (line.shopProcess) {
    const measured = line.workQuantity?.trim() ?? "";
    if (!/^\d{1,9}(?:\.\d{1,4})?$/.test(measured) || Number(measured) <= 0) {
      return `Enter measured work for ${line.shopProcess} in ${line.workUnit || "the work unit"} (greater than zero, up to four decimal places).`;
    }
    if (!line.workUnit?.trim()) return "Enter a work unit.";
  }
  if (!line.unit.trim()) return "Enter a billing unit, such as hr or ea.";
  if (!/^\d{1,7}(?:\.\d{1,4})?$/.test(line.quantity.trim()) || Number(line.quantity) <= 0 || Number(line.quantity) > 1000000) {
    return line.laborProfileVersion != null
      ? "Check measured work. Calculated hours must be greater than zero and at most 1,000,000."
      : "Enter a quantity greater than zero and at most 1,000,000, with up to four decimal places.";
  }
  if (!/^\d{1,9}(?:\.\d{1,2})?$/.test(line.unitCost.trim())) {
    return "Enter a nonnegative unit cost with up to nine whole digits and two decimal places.";
  }
  return null;
}

function makeBlankLine(category: CostCategory = "material"): EstimateLine {
  return {
    id: crypto.randomUUID(),
    category,
    description: "",
    sourceInventoryItemId: null,
    sourceInventoryName: null,
    quantity: "1",
    unit: category === "labor" ? "hr" : "ea",
    unitCost: "0.00",
  };
}

function parseCatalog(raw: string | null): CatalogItem[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((value): value is CatalogItem => {
      if (!value || typeof value !== "object") return false;
      const item = value as Record<string, unknown>;
      return typeof item.id === "string" && typeof item.name === "string" &&
        typeof item.sku === "string" && typeof item.quantity === "number" &&
        Number.isFinite(item.quantity) && typeof item.unit === "string" &&
        typeof item.unitCost === "number" && Number.isFinite(item.unitCost) &&
        item.quantity >= 0 && item.unitCost >= 0;
    });
  } catch {
    return [];
  }
}

function emptyEstimate() {
  return {
    id: null as string | null,
    revision: null as string | null,
    projectId: "",
    title: "",
    description: "",
    status: "draft" as "draft" | "reviewed",
    overheadPercent: "12.00",
    markupPercent: "25.00",
    lines: [] as EstimateLine[],
  };
}

type HistoryProps = { workspaceId: string; estimate: Estimate; projects: Project[]; canManage: boolean };

function EditorHistory({ workspaceId, estimate, projects, canManage }: HistoryProps) {
  const [expanded, setExpanded] = useState(false);
  return (
    <details className="rounded-xl border border-[#284663] p-4" onToggle={event => setExpanded(event.currentTarget.open)}>
      <summary className="cursor-pointer text-sm font-semibold">Revision history</summary>
      {expanded && <RevisionHistory workspaceId={workspaceId} estimate={estimate} projects={projects} canManage={canManage} />}
    </details>
  );
}

function RevisionHistory({ workspaceId, estimate, projects, canManage }: HistoryProps) {
  const [revision, setRevision] = useState(estimate.revision);
  const latest = BigInt(estimate.revision);
  const selected = BigInt(revision);
  const pageSize = BigInt(25);
  const high = latest - ((latest - selected) / pageSize) * pageSize;
  const low = high > pageSize ? high - pageSize + BigInt(1) : BigInt(1);
  const choices: string[] = [];
  for (let n = high; n >= low; n -= BigInt(1)) choices.push(n.toString());

  return (
    <section aria-label="Estimate revision history" className="w-full space-y-4 border-t border-[#284663] pt-4">
      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-sm text-[#A7C4DC]">
          <span className="block">Saved revision</span>
          <select className={inputClass} value={revision} onChange={(event) => setRevision(event.target.value)}>
            {choices.map((value) => <option key={value} value={value}>Revision {value}{value === estimate.revision ? " (latest)" : ""}</option>)}
          </select>
        </label>
        <a className="rounded-lg border border-[#416D91] px-3 py-2 text-sm font-semibold text-[#A7C7E2]" href={"/estimate/time?" + new URLSearchParams({ workspaceId, estimateId: estimate.id, revision: String(revision) })}>Labor time</a>
        <ActionButton type="button" variant="secondary" onClick={() => void openEstimatePrint(workspaceId, estimate.id, revision)}>Print / PDF</ActionButton>
        {low > BigInt(1) && <ActionButton variant="secondary" onClick={() => setRevision(String(low - BigInt(1)))}>Older revisions</ActionButton>}
        {high < latest && <ActionButton variant="secondary" onClick={() => setRevision(String(high + BigInt(1)))}>Newer revisions</ActionButton>}
      </div>
      <RevisionSnapshot key={revision} workspaceId={workspaceId} estimate={estimate} revision={revision} projects={projects} canManage={canManage} />
    </section>
  );
}

function RevisionSnapshot({ workspaceId, estimate, revision, projects, canManage }: HistoryProps & { revision: string }) {
  const estimateId = estimate.id;
  const [quote, setQuote] = useState<Estimate | null>(null);
  const [problem, setProblem] = useState("");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const query = new URLSearchParams({ workspaceId, estimateId, revision });
        const response = await fetch(`/api/estimates?${query}`, {
          credentials: "same-origin", cache: "no-store", signal: controller.signal,
        });
        if (response.status === 404) throw new Error("No saved snapshot is available for this revision.");
        if (response.status === 401) throw new Error("Sign in again to view revision history.");
        if (response.status === 403) throw new Error("You do not have access to this estimate.");
        if (!response.ok) throw new Error("Could not load the saved revision.");
        const data = await response.json();
        if (data.workspaceId !== workspaceId || data.estimate?.id !== estimateId ||
            data.estimate.revision !== revision || !Array.isArray(data.estimate.lines)) {
          throw new Error("The response did not match the selected revision.");
        }
        if (!controller.signal.aborted) setQuote(data.estimate);
      } catch (error) {
        if (!controller.signal.aborted) setProblem(error instanceof Error ? error.message : "Could not load the saved revision.");
      }
    }
    void load();
    return () => controller.abort();
  }, [workspaceId, estimateId, revision, attempt]);

  if (problem) return (
    <div className="flex flex-wrap items-center gap-3">
      <p role="alert" className="text-sm text-amber-200">{problem}</p>
      <ActionButton variant="secondary" onClick={() => { setProblem(""); setAttempt(attempt + 1); }}>Retry</ActionButton>
    </div>
  );
  if (!quote) return <p role="status" className="text-sm text-[#A7C4DC]">Loading revision {revision}...</p>;
  const money = (value: string) => moneyFromCents(centsFromDecimal(value));
  return (
    <div className="space-y-4 text-sm">
      <div>
        <h3 className="font-semibold text-white">{quote.title} · Revision {quote.revision}</h3>
        <p className="text-[#A7C4DC]">{quote.reference_number} · {quote.projectId ? [quote.projectReference, quote.projectName].filter(Boolean).join(" ") : "No project linked"} · {quote.status === "reviewed" ? "Reviewed" : "Draft"} · {new Date(quote.updatedAt).toLocaleString()}</p>
        {quote.description && <p className="mt-2 whitespace-pre-wrap">{quote.description}</p>}
      </div>
      <div className="overflow-x-auto rounded-lg border border-[#284663]">
        <table aria-label="Saved estimate lines" className="w-full min-w-[580px] text-left">
          <thead className="bg-[#142E49] text-[#A7C7E2]"><tr>
            {["Line", "Cost type", "Description", "Quantity", "Unit", "Unit cost", "Extended cost"].map(label =>
              <th scope="col" key={label} className="px-3 py-2">{label}</th>)}
          </tr></thead>
          <tbody>{quote.lines.map((line, index) => (
            <tr key={line.id} className="border-t border-[#284663]">
              <th scope="row" className="px-3 py-2 tabular-nums">{index + 1}</th>
              <td className="px-3 py-2 capitalize">{line.category}</td>
              <td className="px-3 py-2">{line.description}{line.group && <GroupBreakdown line={line} />}{line.shopProcess && <div className="text-xs text-[#A7C4DC]">{line.shopProcess} · {line.workQuantity} {line.workUnit}{line.minutesPerUnit ? ` · ${line.minutesPerUnit} min per ${line.workUnit}` : ""}</div>}{line.sourceInventoryName && <div className="text-xs text-[#91ACC5]">{line.sourceInventoryName}</div>}</td>
              <td className="px-3 py-2 tabular-nums">{line.quantity}</td>
              <td className="px-3 py-2">{line.unit}</td>
              <td className="px-3 py-2 tabular-nums">{money(line.unitCost)}</td>
              <td className="px-3 py-2 tabular-nums">{line.extendedCost == null ? "Unavailable" : money(line.extendedCost)}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      <dl className="grid gap-x-6 gap-y-3 sm:grid-cols-3">
        {[
          ["Direct cost", money(quote.directCost)],
          [`Overhead (${quote.overheadPercent}%)`, money(quote.overheadCost)],
          ["Total cost", money(quote.totalCost)],
          [`Profit (${quote.markupPercent}% markup)`, money(quote.estimatedProfit)],
          ["Estimated price", money(quote.estimatedPrice)],
          ["Margin", `${quote.estimatedMarginPercent}%`],
        ].map(([label, value]) => <div key={label}><dt className="text-xs text-[#A7C4DC]">{label}</dt><dd className="font-semibold tabular-nums">{value}</dd></div>)}
      </dl>
      <RecordEstimateAward
        workspaceId={workspaceId}
        estimateId={estimateId}
        revision={revision}
        price={money(quote.estimatedPrice)}
        currentProjectId={estimate.projectId}
        revisionProjectId={quote.projectId}
        canManage={canManage}
        projects={projects.filter(project => project.lifecycle_status === "active")}
      />
    </div>
  );
}

export default function EstimatesClient({
  workspaceId,
  workspaceName,
  canManageEstimates,
}: {
  workspaceId: string;
  workspaceName: string;
  canManageEstimates: boolean;
}) {
  const [historyKey, setHistoryKey] = useState<string | null>(null);
  const [projects, setProjects] = useState<Project[]>([]);
  const [estimates, setEstimates] = useState<Estimate[]>([]);
  const [laborSettings, setLaborSettings] = useState<LaborSettings | null>(null);
  const [groups, setGroups] = useState<Recipe[]>([]);
  const [groupWindow, setGroupWindow] = useState<{ trade: Trade; kind: GroupKind; recipe?: Recipe } | null>(null);
  const availableGroups = [...diningGroups.filter(g => g.kind !== "material" || !groups.some(t => t.diningSize)), ...groups];
  const [creatingMaterial, setCreatingMaterial] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [openingEditor, setOpeningEditor] = useState(false);
  const [starterProcesses, setStarterProcesses] = useState<ShopProcess[]>([]);
  const shopProcesses = [...starterProcesses, ...(laborSettings?.customProcesses ?? [])];
  const [catalog, setCatalog] = useState<CatalogItem[]>([]);
  const [catalogItemId, setCatalogItemId] = useState("");
  const editor = useRef<HTMLDialogElement>(null);
  const originalDraft = useRef("");
  const lineToFocus = useRef<string | null>(null);
  const projectField = useRef<HTMLSelectElement>(null);
  const [editorError, setEditorError] = useState<string | null>(null);
  const [draft, setDraft] = useState(emptyEstimate);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [loadingCatalog, setLoadingCatalog] = useState(true);

  useEffect(() => {
    const controller = new AbortController();

    async function loadData() {
      setLoading(true);
      setError(null);
      try {
        const [projectResponse, estimateResponse] = await Promise.all([
          fetch(`/api/projects?workspaceId=${encodeURIComponent(workspaceId)}`, {
            credentials: "same-origin",
            cache: "no-store",
            signal: controller.signal,
          }),
          fetch(`/api/estimates?workspaceId=${encodeURIComponent(workspaceId)}`, {
            credentials: "same-origin",
            cache: "no-store",
            signal: controller.signal,
          }),
        ]);
        const [projectData, estimateData] = await Promise.all([
          projectResponse.json(),
          estimateResponse.json(),
        ]);
        if (!projectResponse.ok) throw new Error(projectData.error ?? "Projects could not be loaded.");
        if (!estimateResponse.ok) throw new Error(estimateData.error ?? "Estimates could not be loaded.");
        if (projectData.workspaceId !== workspaceId || !Array.isArray(projectData.projects)) {
          throw new Error("The Projects response did not match this workspace.");
        }
        if (estimateData.workspaceId !== workspaceId || !Array.isArray(estimateData.estimates)) {
          throw new Error("The Estimates response did not match this workspace.");
        }
        if (!controller.signal.aborted) {
          setProjects(projectData.projects.filter((project: Project) => project.lifecycle_status === "active"));
          setEstimates(estimateData.estimates as Estimate[]);
          setGroups(estimateData.groups ?? []);
          setStarterProcesses(estimateData.starterProcesses ?? estimateData.shopProcesses ?? []);
          setLaborSettings(estimateData.laborSettings ?? null);
        }
      } catch (loadError) {
        if (!controller.signal.aborted) {
          setError(loadError instanceof Error ? loadError.message : "Unable to load Estimates.");
        }
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    }

    function loadCatalog() {
      setLoadingCatalog(true);
      const items = parseCatalog(window.localStorage.getItem(inventoryStorageKey));
      setCatalog(items);
      setLoadingCatalog(false);
    }

    void loadData();
    loadCatalog();
    window.addEventListener("storage", loadCatalog);
    return () => {
      controller.abort();
      window.removeEventListener("storage", loadCatalog);
    };
  }, [workspaceId]);

  const editingEstimate = estimates.find(item => item.id === draft.id);

  const directCostCents = useMemo(
    () => draft.lines.reduce((sum, line) => sum + lineCostCents(line), BigInt(0)),
    [draft.lines]
  );
  const overheadCostCents = centsFromPercent(directCostCents, draft.overheadPercent);
  const totalCostCents = directCostCents + overheadCostCents;
  const profitCents = centsFromPercent(totalCostCents, draft.markupPercent);
  const estimatePriceCents = totalCostCents + profitCents;
  const marginBasisPoints = estimatePriceCents === BigInt(0)
    ? BigInt(0)
    : (profitCents * BigInt(10000) + estimatePriceCents / BigInt(2)) / estimatePriceCents;

  function updateDraft<K extends keyof ReturnType<typeof emptyEstimate>>(
    key: K,
    value: ReturnType<typeof emptyEstimate>[K]
  ) {
    setDraft((current) => ({ ...current, [key]: value, ...(key === "status" ? {} : { status: "draft" as const }) }));
    setNotice(null);
  }

  const [sharing, setSharing] = useState(false);
  const [feedStatus, setFeedStatus] = useState("");
  const draftIdentity = useRef("");
  const previewSequence = useRef(0);
  // Only measured process data leaves the editor. Memoize the serialized inputs so
  // typing a title or scope note never generates an observation.
  function measuredPreview(line: EstimateLine) {
    if (!line.shopProcess || line.laborProfileVersion == null || Number(line.workQuantity) <= 0 || !Number(line.quantity)) return [];
    return [{ category: "labor", description: line.shopProcess, unit: "hr", shopProcess: line.shopProcess,
      workQuantity: line.workQuantity, workUnit: line.workUnit, laborProfileVersion: line.laborProfileVersion }];
  }
  const previewLines: unknown[] = [];
  for (const line of draft.lines) {
    if (line.category !== "labor") continue;
    if (line.group) {
      previewLines.push({ category: "labor", description: "Labor group", unit: "group",
        group: { parts: line.group.parts.flatMap(measuredPreview), size: line.group.size } });
    } else {
      previewLines.push(...measuredPreview(line));
    }
  }
  const preview = JSON.stringify(previewLines);

  useEffect(() => {
    if (!sharing) return;
    const controller = new AbortController();
    const sequence = ++previewSequence.current;
    const timer = window.setTimeout(async () => {
      try {
        const response = await fetch("/api/estimates?view=laborPreview", {
          method: "PUT", credentials: "same-origin", signal: controller.signal,
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ workspaceId, draftId: draftIdentity.current, sequence, lines: JSON.parse(preview) }),
        });
        if (!response.ok) throw new Error("Could not share these measurements. Toggle sharing to retry.");
        if (!controller.signal.aborted) setFeedStatus("Measurements shared.");
      } catch (error) {
        if (!controller.signal.aborted) setFeedStatus(error instanceof Error ? error.message : "Sharing failed.");
      }
    }, 800);
    return () => { window.clearTimeout(timer); controller.abort(); };
  }, [sharing, preview, workspaceId]);

  function stopSharing() {
    setSharing(false);
    setFeedStatus("");
  }

  async function showEditor(nextDraft: ReturnType<typeof emptyEstimate>) {
    if (!canManageEstimates || saving || !editor.current) return;
    if (openingEditor) return;
    setOpeningEditor(true);
    try {
      setLaborSettings(await readLaborSettings(workspaceId));
    } catch (error) {
      setError(error instanceof Error ? error.message : "Unable to load shop rates.");
      return;
    } finally {
      setOpeningEditor(false);
    }
    if (!editor.current || editor.current.open) return;
    stopSharing();
    draftIdentity.current = crypto.randomUUID();
    previewSequence.current = 0;
    originalDraft.current = JSON.stringify(nextDraft);
    setDraft(nextDraft);
    setCatalogItemId("");
    setEditorError(null);
    setNotice(null);
    editor.current.showModal();
    editor.current.scrollTop = 0;
    projectField.current?.focus();
  }

  function closeEditor() {
    if (saving) return;
    if (JSON.stringify(draft) !== originalDraft.current &&
        !window.confirm("Discard the unsaved changes to this estimate?")) return;
    stopSharing();
    editor.current?.close();
  }

  function newEstimate() {
    showEditor(emptyEstimate());
  }

  function openEstimate(estimate: Estimate) {
    showEditor({
      id: estimate.id,
      revision: estimate.revision,
      projectId: estimate.projectId ?? "",
      title: estimate.title,
      description: estimate.description ?? "",
      status: estimate.status,
      overheadPercent: estimate.overheadPercent,
      markupPercent: estimate.markupPercent,
      lines: estimate.lines.map((line) => ({ ...line, id: line.id, quantity: String(line.quantity) })),
    });
  }

  function focusAddedLine(field: HTMLInputElement | HTMLSelectElement | null, id: string) {
    if (!field || lineToFocus.current !== id) return;
    lineToFocus.current = null;
    field.focus();
    if (field instanceof HTMLInputElement) field.select();
  }

  function addCatalogItem() {
    const item = catalog.find((candidate) => candidate.id === catalogItemId);
    if (!item) return;
    const id = crypto.randomUUID();
    lineToFocus.current = id;
    setDraft((current) => ({
      ...current,
      status: "draft",
      lines: [
        ...current.lines,
        {
          id,
          category: "material",
          description: item.name,
          sourceInventoryItemId: item.id,
          sourceInventoryName: item.name,
          quantity: "1",
          unit: item.unit,
          unitCost: item.unitCost.toFixed(2),
        },
      ],
    }));
    setCatalogItemId("");
    setNotice(null);
  }

  function updateLine(lineId: string, patch: Partial<EstimateLine>) {
    setDraft((current) => ({
      ...current,
      status: "draft",
      lines: current.lines.map((line) => line.id === lineId ? { ...line, ...patch } : line),
    }));
    setNotice(null);
  }

  function addManualLine() {
    const line = makeBlankLine("labor");
    lineToFocus.current = line.id;
    setDraft((current) => ({ ...current, status: "draft", lines: [...current.lines, line] }));
  }

  function removeLine(lineId: string) {
    setDraft((current) => ({
      ...current,
      status: "draft",
      lines: current.lines.filter((line) => line.id !== lineId),
    }));
  }

  async function reloadEstimates() {
    const response = await fetch(`/api/estimates?workspaceId=${encodeURIComponent(workspaceId)}`, {
      credentials: "same-origin",
      cache: "no-store",
    });
    const data = await response.json();
    if (!response.ok || data.workspaceId !== workspaceId || !Array.isArray(data.estimates)) {
      throw new Error(data.error ?? "The Estimates list could not be refreshed.");
    }
    setEstimates(data.estimates as Estimate[]);
  }

  async function saveEstimate(status: "draft" | "reviewed") {
    if (!canManageEstimates || saving) return;
    if (!draft.title.trim()) {
      setEditorError("Enter an estimate title.");
      return;
    }
    if (draft.lines.length === 0) {
      setEditorError("Add at least one cost line before saving.");
      return;
    }
    for (const [index, line] of draft.lines.entries()) {
      const problem = lineProblem(line);
      if (problem) {
        setEditorError(`Cost line ${index + 1}: ${problem}`);
        return;
      }
    }

    setSaving(true);
    setEditorError(null);
    setNotice(null);
    try {
      const payload = {
        workspaceId,
        ...(sharing ? { draftId: draftIdentity.current } : {}),
        ...(draft.id ? { estimateId: draft.id, expectedRevision: draft.revision } : {}),
        projectId: draft.projectId || null,
        title: draft.title.trim(),
        description: draft.description.trim() || null,
        status,
        overheadPercent: draft.overheadPercent,
        markupPercent: draft.markupPercent,
        lines: draft.lines.map(({ id: _id, extendedCost: _extendedCost, ...line }) => line),
      };
      const response = await fetch("/api/estimates", {
        method: draft.id ? "PATCH" : "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await response.json();
      if (!response.ok || !data.estimate?.id) {
        throw new Error(data.error ?? "The estimate could not be saved.");
      }
      stopSharing();
      editor.current?.close();
      setNotice(status === "reviewed" ? "Estimate saved and marked reviewed." : "Estimate draft saved.");
      try {
        await reloadEstimates();
      } catch {
        setError("Your estimate was saved. Refresh the page to load the updated list.");
      }
    } catch (saveError) {
      setEditorError(saveError instanceof Error ? saveError.message : "The estimate could not be saved.");
    } finally {
      setSaving(false);
    }
  }

  const totals = useMemo(() => {
    const result = { material: BigInt(0), labor: BigInt(0), price: BigInt(0), profit: BigInt(0) };
    for (const estimate of estimates) {
      result.price += centsFromDecimal(estimate.estimatedPrice);
      result.profit += centsFromDecimal(estimate.estimatedProfit);
      for (const line of estimate.lines) {
        if (line.category === "material" || line.category === "labor") {
          result[line.category] += line.extendedCost == null
            ? lineCostCents(line) : centsFromDecimal(line.extendedCost);
        }
      }
    }
    return result;
  }, [estimates]);

  return (
    <ModulePage>
      <ModuleHeader
        module={definition}
        actions={<div className="flex flex-wrap gap-2">
          {canManageEstimates && <ActionButton variant="secondary" onClick={() => setSettingsOpen(true)}
            disabled={loading || saving || openingEditor}>Labor Settings</ActionButton>}
          {canManageEstimates && (["labor", "material"] as const).map(kind =>
            <ActionButton key={kind} variant="secondary" disabled={loading || saving} onClick={() => setGroupWindow({ kind, trade: "woodworking" })}>
              Create {kind === "labor" ? "Labor" : "Material"} Group
            </ActionButton>)}
          <ActionButton variant="primary" onClick={newEstimate} disabled={!canManageEstimates || loading || saving || openingEditor}>
            + New Estimate
          </ActionButton>
        </div>}
      />

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#284663] bg-[#10263E] px-5 py-3">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#91ACC5]">Active Workspace</p>
          <p className="mt-1 text-sm font-semibold text-[#20A66A]">{workspaceName}</p>
        </div>
        <span className="rounded-full border border-[#416D91] bg-[#0B2036] px-3 py-1.5 text-xs font-medium text-[#A7C4DC]">
          {canManageEstimates ? "Management access" : "Read-only access"}
        </span>
      </div>

      {error && <p role="alert" className="rounded-xl border border-rose-500/40 bg-rose-950/30 p-4 text-sm text-rose-200">{error}</p>}

      {notice && <p role="status" className="text-sm text-emerald-300">{notice}</p>}

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Material Cost" value={loading ? "…" : moneyFromCents(totals.material)} color="#20A66A" />
        <MetricCard label="Labor Cost" value={loading ? "…" : moneyFromCents(totals.labor)} color="#60A5FA" />
        <MetricCard label="Estimated Price" value={loading ? "…" : moneyFromCents(totals.price)}
          detail={`${estimates.length} saved estimate${estimates.length === 1 ? "" : "s"}`} color="#F2B86B" />
        <MetricCard label="Estimated Profit" value={loading ? "…" : moneyFromCents(totals.profit)} color="#80D5A7" />
      </div>

      {creatingMaterial && canManageEstimates && <MaterialEntryWindow onReturn={() => setCreatingMaterial(false)}
        onSaved={id => {
          setCatalog(parseCatalog(window.localStorage.getItem(inventoryStorageKey)));
          if (!groupWindow) setCatalogItemId(id);
        }} />}

      {groupWindow && canManageEstimates && <GroupWindow trade={groupWindow.trade} kind={groupWindow.kind} recipe={groupWindow.recipe}
        workspaceId={workspaceId} catalog={catalog} processes={shopProcesses} settings={laborSettings}
        onCreateMaterial={() => setCreatingMaterial(true)} onClose={() => setGroupWindow(null)} onSaved={template => {
          setGroups(current => [...current.filter(g => g.id !== template.id), template]);
          setGroupWindow(null); setNotice("Group saved.");
        }} onAdd={(line, template) => {
          if (template) setGroups(current => [...current.filter(g => g.id !== template.id), template]);
          setDraft(current => ({ ...current, status: "draft", lines: [...current.lines, line] }));
          setEditorError(null); setGroupWindow(null);
        }} />}
      {settingsOpen && canManageEstimates && <LaborSettingsWindow key={workspaceId}
        workspaceId={workspaceId} processes={starterProcesses} onClose={() => setSettingsOpen(false)}
        onSaved={settings => { setLaborSettings(settings); setSettingsOpen(false); setNotice("Workspace labor settings saved."); }} />}

      <dialog ref={editor} aria-labelledby="estimate-editor-title"
        className="fixed inset-0 m-auto max-h-[92dvh] w-[min(64rem,96vw)] max-w-none overflow-y-auto overscroll-contain rounded-2xl border border-[#315574] bg-[#08182B] p-0 text-[#E8F2FF] shadow-2xl backdrop:bg-black/70"
        onCancel={(event) => { event.preventDefault(); closeEditor(); }}>
        <header className="sticky top-0 z-10 border-b border-[#284663] bg-[#10263E] px-5 py-3">
          <div className="flex items-center justify-between gap-4">
            <h2 id="estimate-editor-title" className="text-xl font-semibold">{draft.id ? "Edit Estimate" : "New Estimate"}</h2>
            <ActionButton type="button" variant="secondary" onClick={closeEditor} disabled={saving}>Close</ActionButton>
          </div>
          {editorError && <p role="alert" className="mt-2 text-sm text-rose-200">{editorError}</p>}
        </header>
        <div className="space-y-5 p-4 sm:p-6">
          <div className="grid gap-4 md:grid-cols-2">
            <label className="space-y-2 text-sm text-[#A7C4DC]">
              <span>Project (optional)</span>
              <select
                ref={projectField}
                className={inputClass}
                value={draft.projectId}
                disabled={!canManageEstimates || saving}
                onChange={(event) => {
                  const project = projects.find((item) => item.id === event.target.value);
                  setDraft((current) => ({
                    ...current,
                    projectId: event.target.value,
                    title: !current.title.trim() || current.title.startsWith("Estimate for ")
                      ? project ? `Estimate for ${project.name}` : ""
                      : current.title,
                    status: "draft",
                  }));
                  setNotice(null);
                }}
              >
                <option value="">No project linked</option>
                {projects.map((project) => (
                  <option key={project.id} value={project.id}>{project.reference_number} · {project.name}</option>
                ))}
              </select>
              <span className="block text-xs text-[#A7C4DC]">You can link a project after the work is awarded.</span>
            </label>

            <label className="space-y-2 text-sm text-[#A7C4DC]">
              <span>Estimate Title</span>
              <input className={inputClass} value={draft.title} maxLength={200} disabled={!canManageEstimates || saving}
                onChange={(event) => updateDraft("title", event.target.value)} placeholder="e.g. Conference table build" />
            </label>
          </div>

          <label className="block space-y-2 text-sm text-[#A7C4DC]">
            <span>Scope notes</span>
            <textarea className={inputClass} rows={3} maxLength={4000} value={draft.description} disabled={!canManageEstimates || saving}
              onChange={(event) => updateDraft("description", event.target.value)} placeholder="Specifications, assumptions, exclusions, and other estimate context" />
          </label>

          <div className="text-sm text-[#A7C4DC]">
            <label className="flex items-center gap-2">
              <input type="checkbox" checked={sharing} disabled={saving}
                onChange={event => { setFeedStatus(""); setSharing(event.target.checked); }} />
              Share live process measurements with the workspace analysis feed
            </label>
            {sharing && <p role="status" className="mt-1 text-xs">{feedStatus || "Sharing draft measurements as you edit."}</p>}
          </div>
          <section className="space-y-3 border-t border-[#284663] pt-4">
            <h3 className="text-base font-semibold">Cost lines</h3>
            {draft.lines.length > 0 && <div className="overflow-x-auto rounded-xl border border-[#284663]">
              <table className="w-full min-w-[900px] border-collapse text-left text-sm">
                <thead className="bg-[#142E49] text-xs uppercase tracking-wide text-[#A7C7E2]">
                  <tr>
                    <th scope="col" className="px-3 py-3">Line</th>
                    <th className="px-4 py-3">Cost Type</th><th className="px-4 py-3">Description</th>
                    <th className="px-4 py-3 text-right">Quantity</th><th className="px-4 py-3">Unit</th>
                    <th className="px-4 py-3 text-right">Unit Cost</th><th className="px-4 py-3 text-right">Extended Cost</th>
                    <th className="px-4 py-3">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {draft.lines.map((line, index) => {
                    const isLabor = line.category === "labor" && !line.group;
                    const lineNumber = <th scope="row" rowSpan={isLabor ? 2 : 1} className="px-3 py-3 align-top tabular-nums">{index + 1}</th>;
                    const extendedCents = lineCostCents(line);
                    return (
                      <Fragment key={line.id}>
                      {isLabor && (
                        <tr className="border-t border-[#315574] bg-[#10263E]">{lineNumber}<td colSpan={7} className="p-3">
                          <div className="grid gap-3 sm:grid-cols-3">
                            <label>Shop process
                              <select ref={field => focusAddedLine(field, line.id)} className={inputClass} value={line.shopProcess ?? ""} disabled={!canManageEstimates || saving}
                                onChange={event => {
                                  const process = shopProcesses.find(option => option.name === event.target.value);
                                  updateLine(line.id, {
                                    shopProcess: process?.name ?? null, workQuantity: process ? "" : null,
                                    workUnit: process?.unit ?? null, unit: process ? "hr" : line.unit,
                                    laborProfileVersion: process ? laborSettings?.version ?? null : null,
                                    minutesPerUnit: process ? laborSettings?.minutes[process.name] ?? null : null,
                                    quantity: process ? "" : (line.quantity || "1"),
                                    unitCost: process ? laborSettings?.hourlyRate ?? "0.00" : line.unitCost,
                                    description: !line.description.trim() || line.description === line.shopProcess
                                      ? (process?.name ?? "") : line.description,
                                  });
                                }}>
                                <option value="">General labor</option>
                                {shopProcesses.map(option => <option key={option.name}>{option.name}</option>)}
                              </select>
                            </label>
                            {line.shopProcess && <>
                              <label>Measured work
                                <input type="number" min="0.0001" step="0.0001" className={inputClass}
                                  value={line.workQuantity ?? ""} disabled={!canManageEstimates || saving}
                                  onChange={event => updateLine(line.id, { workQuantity: event.target.value,
                                    ...(line.minutesPerUnit ? { quantity: measuredHours(event.target.value, line.minutesPerUnit) } : {}) })} />
                              </label>
                              <label>Work unit
                                <input className={inputClass} maxLength={40} value={line.workUnit ?? ""}
                                  readOnly={line.laborProfileVersion != null || !!line.group} disabled={!canManageEstimates || saving}
                                  onChange={event => updateLine(line.id, { workUnit: event.target.value })} />
                              </label>
                            </>}
                          </div>
                        </td></tr>
                      )}
                      <tr className="border-t border-[#284663]">
                        {!isLabor && lineNumber}
                        <td className="px-3 py-3">
                          <select aria-label={`Cost type for ${line.description || "line item"}`} className={`${inputClass} min-w-32`} value={line.category} disabled={!canManageEstimates || saving || !!line.group}
                            onChange={(event) => {
                              const category = event.target.value as CostCategory;
                              updateLine(line.id, { category, shopProcess: null, workQuantity: null, workUnit: null,
                                laborProfileVersion: null, minutesPerUnit: null, unit: category === "labor" ? "hr" : line.unit });
                            }}>
                            <option value="material">Material</option><option value="labor">Labor</option><option value="equipment">Equipment</option><option value="other">Other</option>
                          </select>
                        </td>
                        <td className="px-3 py-3">
                          <input aria-label={`Description for ${line.description || "line item"}`} className={inputClass} maxLength={240} value={line.description} placeholder={line.shopProcess === "Assembly" ? "Assembly type, e.g. drawer box" : undefined} disabled={!canManageEstimates || saving}
                            onChange={(event) => updateLine(line.id, { description: event.target.value })} />
                          {line.group && <GroupBreakdown line={line} />}
                          {line.sourceInventoryName && <p className="mt-1 text-[11px] text-[#91ACC5]">Inventory snapshot: {line.sourceInventoryName}</p>}
                        </td>
                        <td className="px-3 py-3">{line.shopProcess && <span className="block text-xs text-[#A7C4DC]">Labor hours</span>}<input ref={isLabor ? undefined : field => focusAddedLine(field, line.id)} aria-label={`Quantity for ${line.description || "line item"}`} type="number" min="0.0001" step="0.0001" className={`${inputClass} min-w-28 text-right tabular-nums`} value={line.quantity} readOnly={line.laborProfileVersion != null || !!line.group} disabled={!canManageEstimates || saving} onChange={(event) => updateLine(line.id, { quantity: event.target.value })} /></td>
                        <td className="px-3 py-3"><input aria-label={`Unit for ${line.description || "line item"}`} className={`${inputClass} min-w-20`} maxLength={40} value={line.unit} disabled={!canManageEstimates || saving || Boolean(line.shopProcess) || !!line.group} onChange={(event) => updateLine(line.id, { unit: event.target.value })} /></td>
                        <td className="px-3 py-3">{line.shopProcess && <span className="block text-xs text-[#A7C4DC]">Hourly rate</span>}<div className="flex min-w-32 items-center gap-1"><span className="text-[#91ACC5]">$</span><input aria-label={`Unit cost for ${line.description || "line item"}`} type="number" min="0" step="0.01" className={`${inputClass} text-right tabular-nums`} value={line.unitCost} readOnly={line.laborProfileVersion != null || !!line.group} disabled={!canManageEstimates || saving} onChange={(event) => updateLine(line.id, { unitCost: event.target.value })} /></div></td>
                        <td className="whitespace-nowrap px-4 py-3 text-right font-semibold tabular-nums">{moneyFromCents(extendedCents)}</td>
                        <td className="px-3 py-3"><button type="button" className="rounded-lg px-2 py-2 text-xs font-semibold text-rose-300 hover:bg-rose-950/40 disabled:opacity-50" disabled={!canManageEstimates || saving} onClick={() => removeLine(line.id)}>Remove</button></td>
                      </tr>
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>}
            <div className="grid gap-3 lg:grid-cols-[minmax(0,1fr)_auto]">
              <label className="space-y-2 text-sm text-[#A7C4DC]">
                <span>Inventory item</span>
                <select className={inputClass} value={catalogItemId} onChange={(event) => setCatalogItemId(event.target.value)} disabled={!canManageEstimates || saving || loadingCatalog}>
                  <option value="">{loadingCatalog ? "Loading local Inventory catalog..." : "Select an Inventory item to snapshot"}</option>
                  {catalog.map((item) => <option key={item.id} value={item.id}>{item.name}{item.sku ? ` · ${item.sku}` : ""} · {item.quantity} {item.unit} available</option>)}
                </select>
              </label>
              <div className="flex items-end gap-2">
                <CreateMaterialButton onClick={() => setCreatingMaterial(true)} />
                <ActionButton type="button" variant="secondary" onClick={addCatalogItem} disabled={!canManageEstimates || !catalogItemId || saving}>Add Material</ActionButton>
                <ActionButton type="button" variant="secondary" onClick={addManualLine} disabled={!canManageEstimates || saving}>Add Cost Line</ActionButton>
              </div>
            </div>
            <label className="block text-sm text-[#A7C4DC]">Add a group
              <select className={inputClass} value="" disabled={saving} onChange={event => {
                const recipe = availableGroups.find(g => g.id === event.target.value);
                if (recipe) setGroupWindow({ kind: recipe.kind, trade: recipe.trade, recipe });
              }}><option value="">Select labor or materials</option>
                {(["labor","material"] as const).map(kind => <optgroup key={kind} label={kind === "labor" ? "Labor groups" : "Material groups"}>
                  {availableGroups.filter(g => g.kind === kind).map(g => <option key={g.id} value={g.id}>
                    {g.name} · {g.trade === "metalwork" ? "Metalwork" : "Woodworking"}
                  </option>)}
                </optgroup>)}
              </select>
            </label>
          </section>

          <details className="space-y-3 border-y border-[#284663] py-3">
            <summary className="cursor-pointer font-semibold">Pricing details</summary>
            <div className="grid gap-4 sm:grid-cols-2">
              <label className="space-y-2 text-sm text-[#A7C4DC]">
                <span>Overhead (%)</span>
                <input type="number" min="0" max="1000" step="0.01" className={inputClass} value={draft.overheadPercent} disabled={!canManageEstimates || saving} onChange={(event) => updateDraft("overheadPercent", event.target.value)} />
              </label>
              <label className="space-y-2 text-sm text-[#A7C4DC]">
                <span>Markup (%)</span>
                <input type="number" min="0" max="1000" step="0.01" className={inputClass} value={draft.markupPercent} disabled={!canManageEstimates || saving} onChange={(event) => updateDraft("markupPercent", event.target.value)} />
              </label>
            </div>
            <p className="mt-4 text-xs leading-5 text-[#91ACC5]">Overhead applies to direct cost. Markup applies to total cost after overhead. The margin shown is estimated profit divided by the estimated selling price; taxes and shipping are excluded.</p>
            <div className="space-y-2 text-sm">
              {[
                ["Direct Cost", moneyFromCents(directCostCents)],
                [`Overhead (${draft.overheadPercent || "0"}%)`, moneyFromCents(overheadCostCents)],
                ["Total Cost", moneyFromCents(totalCostCents)],
                [`Profit (${draft.markupPercent || "0"}% markup)`, moneyFromCents(profitCents)],
              ].map(([label, value]) => <div key={label} className="flex justify-between gap-3"><span className="text-[#A7C4DC]">{label}</span><span className="font-semibold tabular-nums">{value}</span></div>)}
              <div className="flex justify-between"><span>Margin</span><span>{percentFromBasisPoints(marginBasisPoints)}</span></div>
            </div>
          </details>
          <div className="space-y-3">
            <div className="flex justify-between border-t border-[#315574] pt-4 text-base font-semibold"><span>Estimated Price</span><span className="text-[#20A66A]">{moneyFromCents(estimatePriceCents)}</span></div>
            <div className="flex flex-wrap gap-3 pt-3">
              <ActionButton variant="primary" onClick={() => void saveEstimate("draft")} disabled={!canManageEstimates || saving || loading || draft.lines.length === 0} aria-busy={saving}>{saving ? "Saving..." : draft.id ? "Save Changes" : "Save Estimate Draft"}</ActionButton>
              <ActionButton variant="secondary" onClick={() => void saveEstimate("reviewed")} disabled={!canManageEstimates || saving || loading || draft.lines.length === 0} aria-busy={saving}>Save as Reviewed</ActionButton>
            </div>
          </div>
          {editingEstimate && <EditorHistory key={editingEstimate.id + "/" + editingEstimate.revision}
            workspaceId={workspaceId} estimate={editingEstimate} projects={projects} canManage={canManageEstimates} />}
        </div>
      </dialog>

      <a className="text-sm text-[#91C8FF] underline" href={"/estimate/time?" + new URLSearchParams({ workspaceId })}>My shop timer</a>
      <Panel title="Saved Estimates" description="Estimates retain the material price snapshots and calculations used at save time.">
        {loading ? <p role="status" className="text-sm text-[#A7C4DC]">Loading saved estimates...</p> : estimates.length === 0 ? (
          <p className="rounded-xl border border-dashed border-[#355979] p-8 text-center text-sm text-[#91ACC5]">No estimates saved in {workspaceName} yet.</p>
        ) : (
          <div className="space-y-3">
            {estimates.map((estimate) => {
              const key = workspaceId + "/" + estimate.id;
              const showingHistory = historyKey === key;
              return (
              <article key={estimate.id} className="flex flex-wrap items-center justify-between gap-4 rounded-xl border border-[#284663] bg-[#0B2036] p-4">
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-semibold text-white">{estimate.title}</p>
                    <StatusBadge tone={estimate.status === "reviewed" ? "success" : "warning"}>{estimate.status === "reviewed" ? "Reviewed" : "Draft"}</StatusBadge>
                  </div>
                  <p className="mt-1 text-xs text-[#91ACC5]">{estimate.reference_number} · {estimate.projectId ? [estimate.projectReference, estimate.projectName].filter(Boolean).join(" ") : "No project linked"} · Updated {new Date(estimate.updatedAt).toLocaleDateString("en-US")}</p>
                  <p className="mt-2 text-sm text-[#BBD0E3]">{estimate.lines.length} cost lines · Total {moneyFromCents(centsFromDecimal(estimate.estimatedPrice))} · {estimate.estimatedMarginPercent}% margin</p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <a className="rounded-lg border border-[#416D91] px-3 py-2 text-sm font-semibold text-[#A7C7E2]" href={"/estimate/time?" + new URLSearchParams({ workspaceId, estimateId: estimate.id, revision: String(estimate.revision) })}>Labor time</a>
                  <ActionButton type="button" variant="secondary" onClick={() => void openEstimatePrint(workspaceId, estimate.id, estimate.revision)}>Print / PDF</ActionButton>
                  <button type="button" aria-expanded={showingHistory} className="rounded-lg border border-[#416D91] px-3 py-2 text-sm font-semibold text-[#A7C7E2] hover:bg-[#142E49]"
                    onClick={() => setHistoryKey(showingHistory ? null : key)}>
                    {showingHistory ? "Close history" : "Revision history"}
                  </button>
                  <ActionButton variant="secondary" onClick={() => openEstimate(estimate)} disabled={!canManageEstimates || saving || openingEditor}>Open Estimate</ActionButton>
                </div>
                {showingHistory && <RevisionHistory key={key + "/" + estimate.revision} workspaceId={workspaceId} estimate={estimate} projects={projects} canManage={canManageEstimates} />}
              </article>
              );
            })}
          </div>
        )}
      </Panel>
    </ModulePage>
  );
}
