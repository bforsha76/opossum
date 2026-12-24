"use client";
import {CatalogControls,useMaterialCatalog,displayMaterial} from "@/components/SharedMaterials";

import { useContext, useEffect, useMemo, useState } from "react";
import { workspaceStorageKey } from "@/lib/workspaceStorage";
import { readWorkspaceInfo, type WorkspaceInfo } from "@/components/WorkspaceControls";
import MaterialPricePicker from "../estimate/MaterialPricePicker";
import { MaterialEntryContext } from "../estimate/materialEntryContext";
import type { FormEvent } from "react";

import InventoryStockMovements from "@/components/InventoryStockMovements";
import LiveStockByLocation from "@/components/inventory/LiveStockByLocation";
import {
  MetricCard,
  ModuleHeader,
  ModulePage,
} from "@/components/ui/OpossumUI";
import { getModuleDefinition } from "@/lib/config/modules";

import {
  describeHardwood, describeHardwoodMaterial, hardwoodCuts, hardwoodGrades, hardwoodLocations, hardwoodSpecies, hardwoodThicknesses,
} from "./register/hardwood";

import StarterMaterialLibrary from "./StarterMaterialLibrary";
import type { StarterMaterial } from "./starterMaterials";

const moduleDefinition = getModuleDefinition("inventory");

const STORAGE_KEY = "opossum-inventory-v1";
const MOVEMENTS_STORAGE_KEY = "opossum-inventory-movements-v1";

const INVENTORY_CATEGORIES = [
  "Lumber",
  "Slabs",
  "Sheet Goods",
  "Metals",
  "Fabric",
  "Components",
  "Hardware",
  "Finishes",
  "Shop Supplies",
  "Finished Products",
  "Other",
] as const;

const INVENTORY_UNITS = [
  "each",
  "board ft",
  "linear ft",
  "square ft",
  "cubic ft",
  "sheet",
  "pair",
  "pack",
  "set",
  "gallon",
  "quart",
  "pint",
  "ounce",
  "pound",
  "kilogram",
  "meter",
  "liter",
] as const;

type InventoryCategory = (typeof INVENTORY_CATEGORIES)[number];

type InventoryUnit = (typeof INVENTORY_UNITS)[number];

type StockFilter = "all" | "low" | "out";

type DimensionKey = "A" | "B" | "C" | "D";

const DIMENSION_KEYS: DimensionKey[] = ["A", "B", "C", "D"];
const PROFILE_STORAGE_KEY = "opossum-inventory-material-profiles-v1";

type MaterialField = {
  key: DimensionKey;
  label: string;
  unit: string;
  required: boolean;
};

type MaterialProfile = {
  id: string;
  name: string;
  category: InventoryCategory;
  outputUnit: InventoryUnit;
  description: string;
  fields: MaterialField[];
  formula: string;
  custom: boolean;
};

type MeasurementValues = Record<DimensionKey, string>;

type MaterialSnapshot = {
  profileId: string;
  profileName: string;
  pieces: number;
  dimensions: Record<DimensionKey, number | null>;
  calculatedPerPiece: number;
  calculatedTotal: number;
  outputUnit: InventoryUnit;
  formula: string;
  fieldDefinitions: MaterialField[];
};

type CustomProfileDraft = {
  name: string;
  category: InventoryCategory;
  outputUnit: InventoryUnit;
  description: string;
  formula: string;
  fields: Record<DimensionKey, { label: string; unit: string }>;
};

const MATERIAL_PROFILES: MaterialProfile[] = [
  {
    id: "rough-lumber", name: "Rough Lumber", category: "Lumber",
    outputUnit: "board ft", description: "Calculate board feet from actual thickness, width, and length.",
    fields: [
      { key: "A", label: "Thickness", unit: "in", required: true },
      { key: "B", label: "Width", unit: "in", required: true },
      { key: "C", label: "Length", unit: "ft", required: true },
    ],
    formula: "A * B * C / 12", custom: false,
  },
  {
    id: "hardwood-slab", name: "Live-Edge Slab", category: "Slabs",
    outputUnit: "board ft", description: "Uses the average of minimum and maximum measured widths.",
    fields: [
      { key: "A", label: "Thickness", unit: "in", required: true },
      { key: "B", label: "Minimum width", unit: "in", required: true },
      { key: "C", label: "Maximum width", unit: "in", required: true },
      { key: "D", label: "Length", unit: "ft", required: true },
    ],
    formula: "A * (B + C) * D / 24", custom: false,
  },
  {
    id: "sheet-goods", name: "Plywood / Sheet Goods", category: "Sheet Goods",
    outputUnit: "square ft", description: "Surface area in square feet; thickness is stored as a specification.",
    fields: [
      { key: "A", label: "Width", unit: "ft", required: true },
      { key: "B", label: "Length", unit: "ft", required: true },
      { key: "C", label: "Thickness", unit: "in", required: false },
    ],
    formula: "A * B", custom: false,
  },
  {
    id: "steel-tubing", name: "Steel Tubing", category: "Metals",
    outputUnit: "linear ft", description: "Track footage; cross-section and wall are optional specifications.",
    fields: [
      { key: "A", label: "Length", unit: "ft", required: true },
      { key: "B", label: "Profile width", unit: "in", required: false },
      { key: "C", label: "Profile height", unit: "in", required: false },
      { key: "D", label: "Wall thickness", unit: "in", required: false },
    ],
    formula: "A", custom: false,
  },
  {
    id: "steel-bar", name: "Solid Metal Bar", category: "Metals",
    outputUnit: "linear ft", description: "Track linear footage with an optional diameter or width.",
    fields: [
      { key: "A", label: "Length", unit: "ft", required: true },
      { key: "B", label: "Diameter / width", unit: "in", required: false },
    ],
    formula: "A", custom: false,
  },
  {
    id: "sheet-metal", name: "Sheet Metal", category: "Metals",
    outputUnit: "square ft", description: "Calculate sheet area and record optional thickness.",
    fields: [
      { key: "A", label: "Width", unit: "ft", required: true },
      { key: "B", label: "Length", unit: "ft", required: true },
      { key: "C", label: "Thickness", unit: "in", required: false },
    ],
    formula: "A * B", custom: false,
  },
  {
    id: "fabric", name: "Fabric / Textile", category: "Fabric",
    outputUnit: "square ft", description: "Calculate fabric area using width and length in feet.",
    fields: [
      { key: "A", label: "Width", unit: "ft", required: true },
      { key: "B", label: "Length", unit: "ft", required: true },
    ],
    formula: "A * B", custom: false,
  },
  {
    id: "hardware", name: "Hardware / Components", category: "Hardware",
    outputUnit: "each", description: "Enter counted quantities directly.",
    fields: [], formula: "", custom: false,
  },
  {
    id: "finishes", name: "Finishes / Liquids", category: "Finishes",
    outputUnit: "gallon", description: "Enter volume directly; change the unit as needed.",
    fields: [], formula: "", custom: false,
  },
  {
    id: "finished-product", name: "Finished Product", category: "Finished Products",
    outputUnit: "each", description: "Count finished units; bill of materials comes later.",
    fields: [], formula: "", custom: false,
  },
  {
    id: "manual", name: "Manual / Other", category: "Other",
    outputUnit: "each", description: "Enter your own inventory quantity and unit.",
    fields: [], formula: "", custom: false,
  },
];

function emptyMeasurements(): MeasurementValues {
  return { A: "", B: "", C: "", D: "" };
}

function emptyCustomProfileDraft(): CustomProfileDraft {
  return {
    name: "", category: "Other", outputUnit: "each", description: "",
    formula: "A * B * C / 12",
    fields: {
      A: { label: "Thickness", unit: "in" },
      B: { label: "Width", unit: "in" },
      C: { label: "Length", unit: "ft" },
      D: { label: "", unit: "" },
    },
  };
}

// A restricted arithmetic parser: numbers, A-D, + - * /, parentheses.
// No eval(), dynamic code execution, function calls, or arbitrary identifiers.
function evaluateSafeFormula(formula: string, values: Record<DimensionKey, number>): number {
  const expression = formula.replace(/\s+/g, "");
  if (!expression || expression.length > 120) throw new Error("Formula is empty or too long.");
  const tokens = expression.match(/(?:\d+(?:\.\d+)?|\.\d+|[A-D]|[()+\-*/])/g) ?? [];
  if (tokens.join("") !== expression) {
    throw new Error("Formula contains unsupported characters. Use A-D and arithmetic only.");
  }

  let position = 0;
  const factor = (): number => {
    const token = tokens[position++];
    if (token === "+") return factor();
    if (token === "-") return -factor();
    if (token === "(") {
      const value = expressionValue();
      if (tokens[position++] !== ")") throw new Error("Unmatched parentheses.");
      return value;
    }
    if (token && /^[A-D]$/.test(token)) return values[token as DimensionKey];
    if (token && /^(?:\d+(?:\.\d+)?|\.\d+)$/.test(token)) return Number(token);
    throw new Error("Invalid formula syntax.");
  };
  const term = (): number => {
    let value = factor();
    while (tokens[position] === "*" || tokens[position] === "/") {
      const operator = tokens[position++];
      const right = factor();
      if (operator === "/" && right === 0) throw new Error("Division by zero.");
      value = operator === "*" ? value * right : value / right;
    }
    return value;
  };
  const expressionValue = (): number => {
    let value = term();
    while (tokens[position] === "+" || tokens[position] === "-") {
      const operator = tokens[position++];
      const right = term();
      value = operator === "+" ? value + right : value - right;
    }
    return value;
  };
  const result = expressionValue();
  if (position !== tokens.length) throw new Error("Invalid formula syntax.");
  if (!Number.isFinite(result) || result < 0 || result > 1e12) {
    throw new Error("Formula must produce a finite, non-negative quantity.");
  }
  return result;
}

type CalculationResult = {
  perPiece: number;
  total: number;
  pieces: number;
  dimensions: Record<DimensionKey, number | null>;
};

function calculateMaterial(
  profile: MaterialProfile | undefined,
  dimensions: MeasurementValues,
  piecesText: string
): { result: CalculationResult | null; error: string | null } {
  if (!profile || profile.fields.length === 0) return { result: null, error: null };
  if (profile.fields.every((field) => dimensions[field.key].trim() === "")) {
    return { result: null, error: null };
  }
  const pieces = Number(piecesText);
  if (!piecesText.trim() || !Number.isSafeInteger(pieces) || pieces < 1 || pieces > 1000000) {
    return { result: null, error: "Number of matching pieces must be a whole number from 1 to 1,000,000." };
  }
  const vars: Record<DimensionKey, number> = { A: 0, B: 0, C: 0, D: 0 };
  const snapshot: Record<DimensionKey, number | null> = { A: null, B: null, C: null, D: null };
  for (const field of profile.fields) {
    const text = dimensions[field.key].trim();
    if (!text && field.required) return { result: null, error: `Enter ${field.label.toLowerCase()}.` };
    if (!text) continue;
    const value = Number(text);
    if (!Number.isFinite(value) || value <= 0 || value > 1e9) {
      return { result: null, error: `${field.label} must be greater than zero.` };
    }
    vars[field.key] = value;
    snapshot[field.key] = value;
  }
  try {
    const perPiece = evaluateSafeFormula(profile.formula, vars);
    const total = perPiece * pieces;
    if (!Number.isFinite(total) || total > 1e12) {
      return { result: null, error: "Calculated total exceeds the supported range." };
    }
    return { result: { perPiece, total, pieces, dimensions: snapshot }, error: null };
  } catch (error) {
    return { result: null, error: error instanceof Error ? error.message : "Unable to calculate quantity." };
  }
}

function roundQuantity(value: number): number {
  return Math.round((value + Number.EPSILON) * 10000) / 10000;
}

function formatQuantity(value: number): string {
  return value.toLocaleString("en-US", { maximumFractionDigits: 4 });
}

function isMaterialSnapshot(value: unknown): value is MaterialSnapshot {
  if (typeof value !== "object" || value === null) return false;
  const x = value as Record<string, unknown>;
  if (
    typeof x.profileId !== "string" || typeof x.profileName !== "string" ||
    typeof x.pieces !== "number" || !Number.isSafeInteger(x.pieces) || x.pieces < 1 ||
    typeof x.calculatedPerPiece !== "number" || !Number.isFinite(x.calculatedPerPiece) ||
    typeof x.calculatedTotal !== "number" || !Number.isFinite(x.calculatedTotal) ||
    !isInventoryUnit(x.outputUnit) || typeof x.dimensions !== "object" || x.dimensions === null ||
    typeof x.formula !== "string" || !Array.isArray(x.fieldDefinitions)
  ) return false;
  const dims = x.dimensions as Record<string, unknown>;
  return DIMENSION_KEYS.every((key) => dims[key] === null ||
    (typeof dims[key] === "number" && Number.isFinite(dims[key]) && Number(dims[key]) > 0));
}

function isCustomMaterialProfile(value: unknown): value is MaterialProfile {
  if (typeof value !== "object" || value === null) return false;
  const p = value as Record<string, unknown>;
  if (
    typeof p.id !== "string" || !p.id.startsWith("custom-") ||
    p.custom !== true || typeof p.name !== "string" || !p.name.trim() ||
    !isInventoryCategory(p.category) || !isInventoryUnit(p.outputUnit) ||
    typeof p.description !== "string" || typeof p.formula !== "string" ||
    !Array.isArray(p.fields) || p.fields.length < 1 || p.fields.length > 4
  ) return false;
  const fields = p.fields as Record<string, unknown>[];
  const keys = new Set<string>();
  for (const field of fields) {
    if (!DIMENSION_KEYS.includes(field.key as DimensionKey) || keys.has(field.key as string) ||
      typeof field.label !== "string" || !field.label.trim() ||
      typeof field.unit !== "string" || field.required !== true) return false;
    keys.add(field.key as string);
  }
  try {
    const referenced = p.formula.match(/[A-D]/g) ?? [];
    if (!referenced.length || referenced.some((key) => !keys.has(key))) return false;
    evaluateSafeFormula(p.formula, { A: 1, B: 1, C: 1, D: 1 });
    return true;
  } catch {
    return false;
  }
}

type HardwoodDraft = {
  thickness: string;
  species: string;
  customSpecies: string;
  grade: string;
  cut: string;
};

const emptyHardwood: HardwoodDraft = { thickness: "", species: "", customSpecies: "", grade: "", cut: "" };

function describeBrowserHardwood(specs: unknown, locationName: string, nameOverride = "") {
  const location = hardwoodLocations.find(({ name }) => name === locationName);
  return describeHardwood(specs, location?.code, nameOverride);
}

type InventoryItem = {
  id: string;
  name: string;
  sku: string;
  category: InventoryCategory;
  quantity: number;
  unit: InventoryUnit;
  unitCost: number;
  reorderLevel: number;
  supplier: string;
  location: string;
  notes: string;
  createdAt: string;
  updatedAt: string;
  material?: MaterialSnapshot;
  hardwood?: HardwoodDraft;
  estimatedMaterial?: true;
};

type InventoryDraft = {
  name: string;
  sku: string;
  category: InventoryCategory;
  quantity: string;
  unit: InventoryUnit;
  unitCost: string;
  reorderLevel: string;
  supplier: string;
  location: string;
  notes: string;
  materialProfileId: string;
  pieces: string;
  dimensions: MeasurementValues;
  hardwood: HardwoodDraft | null;
  estimatedMaterial: boolean;
};

function createEmptyDraft(): InventoryDraft {
  return {
    name: "",
    sku: "",
    category: "Lumber",
    quantity: "0",
    unit: "board ft",
    unitCost: "0",
    reorderLevel: "0",
    supplier: "",
    location: "",
    notes: "",
    materialProfileId: "rough-lumber",
    hardwood: null,
    estimatedMaterial: false,
    pieces: "1",
    dimensions: emptyMeasurements(),
  };
}

function isInventoryCategory(
  value: unknown
): value is InventoryCategory {
  return (
    typeof value === "string" &&
    (INVENTORY_CATEGORIES as readonly string[]).includes(value)
  );
}

function isInventoryUnit(value: unknown): value is InventoryUnit {
  return (
    typeof value === "string" &&
    (INVENTORY_UNITS as readonly string[]).includes(value)
  );
}

function isInventoryItem(value: unknown): value is InventoryItem {
  if (typeof value !== "object" || value === null) {
    return false;
  }

  const item = value as Record<string, unknown>;

  return (
    typeof item.id === "string" &&
    item.id.length > 0 &&
    typeof item.name === "string" &&
    item.name.trim().length > 0 &&
    typeof item.sku === "string" &&
    isInventoryCategory(item.category) &&
    typeof item.quantity === "number" &&
    Number.isFinite(item.quantity) &&
    item.quantity >= 0 &&
    isInventoryUnit(item.unit) &&
    typeof item.unitCost === "number" &&
    Number.isFinite(item.unitCost) &&
    item.unitCost >= 0 &&
    typeof item.reorderLevel === "number" &&
    Number.isFinite(item.reorderLevel) &&
    item.reorderLevel >= 0 &&
    typeof item.supplier === "string" &&
    typeof item.location === "string" &&
    typeof item.notes === "string" &&
    typeof item.createdAt === "string" &&
    typeof item.updatedAt === "string" &&
    (typeof item.material === "undefined" || isMaterialSnapshot(item.material))
  );
}

function getStockStatus(item: InventoryItem): StockFilter {
  if (item.quantity <= 0) {
    return "out";
  }

  if (item.quantity <= item.reorderLevel) {
    return "low";
  }

  return "all";
}

function getStockLabel(item: InventoryItem): string {
  const status = getStockStatus(item);

  if (status === "out") {
    return "Out of stock";
  }

  if (status === "low") {
    return "Low stock";
  }

  return "In stock";
}

function formatCurrency(value: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(value);
}

// Shared Inventory styling: OPOSSUM midnight theme with a copper accent.
// Projects uses the same dark surfaces with a blue accent.
const fieldClass =
  "mt-1 w-full rounded-xl border border-[#355979] bg-[#0A1C30] px-3 py-2.5 text-sm text-[#E8F2FF] placeholder:text-[#7896B2] outline-none transition focus:border-[#D88748] focus:ring-2 focus:ring-[#D88748]/20 [color-scheme:dark]";

const labelClass = "text-sm font-medium text-[#D1E4F5]";

const primaryButtonClass =
  "inline-flex items-center justify-center rounded-xl bg-[#F2B86B] px-4 py-2.5 text-sm font-semibold text-[#071525] transition hover:bg-[#FFD09A] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F2B86B] disabled:cursor-not-allowed disabled:opacity-50";

const secondaryButtonClass =
  "inline-flex items-center justify-center rounded-xl border border-[#355979] bg-[#10263E] px-4 py-2.5 text-sm font-medium text-[#D5E9FB] transition hover:bg-[#183552]";

export default function InventoryPage() {
  const estimateEntry = useContext(MaterialEntryContext);
  const expectedWorkspace = estimateEntry?.workspaceId;
  const [info, setInfo] = useState<WorkspaceInfo|null>();
  const [problem, setProblem] = useState("");
  useEffect(()=>{
    const controller=new AbortController();
    void readWorkspaceInfo(controller.signal).then(value=>{if(!controller.signal.aborted)setInfo(value);})
      .catch(e=>{if(!controller.signal.aborted)setProblem(e.message);});
    return ()=>controller.abort();
  },[expectedWorkspace]);
  if(problem)return <p role="alert">{problem}</p>;
  if(info===undefined)return <p role="status">Resolving inventory workspace…</p>;
  if(!info?.current || expectedWorkspace && expectedWorkspace!==info.current.id)
    return <p role="alert">Workspace unavailable or changed. Sign in or reload before continuing.</p>;
  return <InventoryWorkspace key={info.current.id+":"+info.userId} workspaceId={info.current.id} userId={info.userId}/>;
}

function InventoryWorkspace({workspaceId,userId}:{workspaceId:string;userId:string}) {
  const estimateEntry = useContext(MaterialEntryContext);
  const itemsKey=workspaceStorageKey(STORAGE_KEY,workspaceId,userId);
  const profilesKey=workspaceStorageKey(PROFILE_STORAGE_KEY,workspaceId,userId);
  const movementsKey=workspaceStorageKey(MOVEMENTS_STORAGE_KEY,workspaceId,userId);
  const [localItems, setItems] = useState<InventoryItem[]>([]);
  const sharedCatalog=useMaterialCatalog(workspaceId);
  const [editVersion,setEditVersion]=useState<number>();
  const items=useMemo<InventoryItem[]>(()=>[
    ...localItems.filter(x=>!x.estimatedMaterial),
    ...(sharedCatalog.data?.items??[]).filter(x=>!x.archived).map(displayMaterial).map(x=>x as InventoryItem)
  ],[localItems,sharedCatalog.data]);
  const [loaded, setLoaded] = useState(false);
  const [storageError, setStorageError] = useState<string | null>(null);

  const [searchTerm, setSearchTerm] = useState("");
  const [categoryFilter, setCategoryFilter] = useState<
    InventoryCategory | "All"
  >("All");
  const [stockFilter, setStockFilter] = useState<StockFilter | "all">("all");

  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<InventoryDraft>(createEmptyDraft);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    if (estimateEntry) estimateEntry.dirty.current = JSON.stringify(draft) !== JSON.stringify(createEmptyDraft());
  }, [draft, estimateEntry]);

  // Load and validate saved inventory without overwriting malformed data.
  useEffect(() => {
    let cancelled = false;

    Promise.resolve().then(() => {
      if (cancelled) {
        return;
      }

      try {
        const saved = window.localStorage.getItem(itemsKey);

        if (saved === null) {
          setItems([]);
          setLoaded(true);
          return;
        }

        const parsed: unknown = JSON.parse(saved);

        if (
          !Array.isArray(parsed) ||
          !parsed.every(isInventoryItem)
        ) {
          throw new Error("The saved inventory data is invalid.");
        }

        setItems(parsed);
        setLoaded(true);
      } catch (error) {
        console.error("Could not load Opossum inventory:", error);

        setStorageError(
          "Inventory could not be loaded safely. Your saved data has not been overwritten. Check the browser console for details."
        );

        setLoaded(true);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [itemsKey]);

  // Save changes only after a successful initial load.
  useEffect(() => {
    if (estimateEntry || !loaded || storageError) {
      return;
    }

    try {
      window.localStorage.setItem(
        itemsKey,
        JSON.stringify(localItems)
      );
 } catch (error) {
  console.error("Could not save Opossum inventory:", error);

  Promise.resolve().then(() => {
    setStorageError(
      "Inventory changes could not be saved. Check browser storage availability."
    );
  });
}
  }, [localItems, loaded, storageError, estimateEntry, itemsKey]);

  const [customProfiles, setCustomProfiles] = useState<MaterialProfile[]>([]);
  const [profilesLoaded, setProfilesLoaded] = useState(false);
  const [profileStorageError, setProfileStorageError] = useState<string | null>(null);
  const [showProfileBuilder, setShowProfileBuilder] = useState(false);
  // Editing keeps the same profile ID so inventory links are not broken.
  const [editingProfileId, setEditingProfileId] = useState<string | null>(null);
  const [customDraft, setCustomDraft] = useState<CustomProfileDraft>(emptyCustomProfileDraft);
  const [customProfileError, setCustomProfileError] = useState<string | null>(null);
  const [profileNotice, setProfileNotice] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    Promise.resolve().then(() => {
      if (cancelled) return;
      try {
        const saved = window.localStorage.getItem(profilesKey);
        if (saved !== null) {
          const parsed: unknown = JSON.parse(saved);
          if (!Array.isArray(parsed) || !parsed.every(isCustomMaterialProfile)) {
            throw new Error("Saved custom material profiles are invalid.");
          }
          setCustomProfiles(parsed);
        }
      } catch (error) {
        console.error("Could not load material profiles:", error);
        setProfileStorageError("Custom profiles could not be loaded safely. Existing profile data has not been overwritten.");
      } finally {
        setProfilesLoaded(true);
      }
    });
    return () => { cancelled = true; };
  }, [profilesKey]);

  useEffect(() => {
    if (estimateEntry || !profilesLoaded || profileStorageError) return;
    try {
      window.localStorage.setItem(profilesKey, JSON.stringify(customProfiles));
    } catch (error) {
      console.error("Could not save material profiles:", error);
      Promise.resolve().then(() => setProfileStorageError("Custom profiles could not be saved. Check browser storage availability."));
    }
  }, [customProfiles, profilesLoaded, profileStorageError, estimateEntry, profilesKey]);

  const profiles = useMemo(() => [...MATERIAL_PROFILES, ...customProfiles], [customProfiles]);
  const selectedProfile = profiles.find((profile) => profile.id === draft.materialProfileId);
  const hardwood = draft.hardwood;
  const estimatedMaterial = Boolean(estimateEntry || draft.estimatedMaterial);
  const hardwoodPreview = estimatedMaterial
    ? describeHardwoodMaterial(hardwood, draft.name)
    : describeBrowserHardwood(hardwood, draft.location, draft.name);
  const priceBookSku = hardwood ? hardwoodPreview?.sku : draft.sku.trim();

  function setHardwoodField(key: keyof HardwoodDraft, value: string) {
    setDraft((current) => current.hardwood
      ? { ...current, hardwood: { ...current.hardwood, [key]: value } }
      : current);
  }
  const calculation = useMemo(
    () => calculateMaterial(selectedProfile, draft.dimensions, draft.pieces),
    [selectedProfile, draft.dimensions, draft.pieces]
  );
  const estimatedCalculatedCost = calculation.result && Number.isFinite(Number(draft.unitCost))
    ? calculation.result.total * Number(draft.unitCost)
    : null;

  function selectMaterialProfile(profileId: string) {
    const profile = profiles.find((candidate) => candidate.id === profileId);
    if (!profile) return;
    setDraft((current) => ({
      ...current,
      materialProfileId: profile.id,
      category: profile.category,
      unit: profile.outputUnit,
      dimensions: emptyMeasurements(),
      pieces: "1",
    }));
  }

  function applyCalculatedQuantity() {
    if (!calculation.result || !selectedProfile) return;
    setDraft((current) => ({
      ...current,
      quantity: String(roundQuantity(calculation.result!.total)),
      unit: selectedProfile.outputUnit,
    }));
  }

  function closeProfileBuilder() {
    setShowProfileBuilder(false);
    setEditingProfileId(null);
    setCustomDraft(emptyCustomProfileDraft());
    setCustomProfileError(null);
  }

  function startNewProfile() {
    if (showProfileBuilder && editingProfileId === null) {
      closeProfileBuilder();
      return;
    }
    setEditingProfileId(null);
    setCustomDraft(emptyCustomProfileDraft());
    setCustomProfileError(null);
    setProfileNotice(null);
    setShowProfileBuilder(true);
  }

  function editCustomProfile(profile: MaterialProfile) {
    if (!profile.custom || !profilesLoaded || profileStorageError) return;
    setEditingProfileId(profile.id);
    setCustomDraft({
      name: profile.name,
      category: profile.category,
      outputUnit: profile.outputUnit,
      description: profile.description,
      formula: profile.formula,
      fields: DIMENSION_KEYS.reduce((values, key) => {
        const field = profile.fields.find((candidate) => candidate.key === key);
        values[key] = { label: field?.label ?? "", unit: field?.unit ?? "" };
        return values;
      }, {} as CustomProfileDraft["fields"]),
    });
    setCustomProfileError(null);
    setProfileNotice(null);
    setShowProfileBuilder(true);
    window.requestAnimationFrame(() => {
      document.getElementById("material-profile-editor")?.scrollIntoView({
        behavior: "smooth", block: "start",
      });
    });
  }

  function saveCustomProfile() {
    setCustomProfileError(null);
    setProfileNotice(null);
    if (!profilesLoaded || profileStorageError) {
      setCustomProfileError("Custom profiles are unavailable until storage loads successfully.");
      return;
    }
    const existingProfile = editingProfileId
      ? customProfiles.find((profile) => profile.id === editingProfileId)
      : undefined;
    if (editingProfileId && !existingProfile) {
      setCustomProfileError("The profile being edited could not be found. No changes were saved.");
      return;
    }
    const name = customDraft.name.trim();
    if (!name || name.length > 80) {
      setCustomProfileError("Enter a profile name with 1-80 characters.");
      return;
    }
    if (profiles.some((profile) => profile.id !== editingProfileId &&
        profile.name.toLowerCase() === name.toLowerCase())) {
      setCustomProfileError("A material profile with this name already exists.");
      return;
    }
    const fields: MaterialField[] = DIMENSION_KEYS
      .filter((key) => customDraft.fields[key].label.trim() !== "")
      .map((key) => ({
        key, label: customDraft.fields[key].label.trim(),
        unit: customDraft.fields[key].unit.trim(), required: true,
      }));
    if (!fields.length || fields.some((field) => field.label.length > 60 || field.unit.length > 20)) {
      setCustomProfileError("Provide at least one measurement field with a short label and unit.");
      return;
    }
    const formula = customDraft.formula.trim();
    const references = formula.match(/[A-D]/g) ?? [];
    if (!references.length || references.some((key) => !fields.some((field) => field.key === key))) {
      setCustomProfileError("Formula variables must refer to measurement fields you have named (A-D).");
      return;
    }
    try {
      evaluateSafeFormula(formula, { A: 1, B: 1, C: 1, D: 1 });
    } catch (error) {
      setCustomProfileError(error instanceof Error ? error.message : "Invalid formula.");
      return;
    }
    const savedProfile: MaterialProfile = {
      id: existingProfile?.id ?? `custom-${crypto.randomUUID()}`,
      name,
      category: customDraft.category,
      outputUnit: customDraft.outputUnit,
      description: customDraft.description.trim(),
      formula,
      fields,
      custom: true,
    };
    if (existingProfile) {
      setCustomProfiles((current) => current.map((profile) =>
        profile.id === existingProfile.id ? savedProfile : profile
      ));
      // Only correct the label on linked inventory snapshots. Their recorded
      // measurements, formulas, calculated totals, and quantities stay unchanged.
      if (existingProfile.name !== name && loaded && !storageError) {
        setItems((current) => current.map((item) =>
          item.material?.profileId === existingProfile.id
            ? { ...item, material: { ...item.material, profileName: name } }
            : item
        ));
      }
      // If the user is also entering an item with this profile, discard
      // in-progress measurements when the measuring rules change.
      const rulesChanged = existingProfile.formula !== savedProfile.formula ||
        existingProfile.outputUnit !== savedProfile.outputUnit ||
        JSON.stringify(existingProfile.fields) !== JSON.stringify(savedProfile.fields);
      if (rulesChanged) {
        setDraft((current) => current.materialProfileId === existingProfile.id
          ? { ...current, dimensions: emptyMeasurements(), pieces: "1",
              unit: savedProfile.outputUnit }
          : current
        );
      }
      setProfileNotice(`Updated "${name}". Existing stock quantities and recorded calculations were not changed.`);
    } else {
      setCustomProfiles((current) => [...current, savedProfile]);
      setProfileNotice(`Created "${name}". Select it when adding an inventory item.`);
      if (showForm) selectMaterialProfileFromCreated(savedProfile);
    }
    closeProfileBuilder();
  }

  function selectMaterialProfileFromCreated(profile: MaterialProfile) {
    setDraft((current) => ({
      ...current, materialProfileId: profile.id,
      category: profile.category, unit: profile.outputUnit,
      dimensions: emptyMeasurements(), pieces: "1",
    }));
  }

  const filteredItems = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();

    return items
      .filter((item) => !item.estimatedMaterial)
      .filter((item) => {
        const matchesSearch =
          query.length === 0 ||
          [
            item.name,
            item.sku,
            item.category,
            item.supplier,
            item.location,
            item.notes,
          ].some((value) => value.toLowerCase().includes(query));

        const matchesCategory =
          categoryFilter === "All" ||
          item.category === categoryFilter;

        const status = getStockStatus(item);

        const matchesStock =
          stockFilter === "all" ||
          (stockFilter === "low" && status === "low") ||
          (stockFilter === "out" && status === "out");

        return matchesSearch && matchesCategory && matchesStock;
      })
      .sort((a, b) => a.name.localeCompare(b.name));
  }, [items, searchTerm, categoryFilter, stockFilter]);

  const benchStock = items.filter((item) => !item.estimatedMaterial);
  const estimatedMaterials = items.filter((item) => item.estimatedMaterial);
  const inventoryValue = benchStock.reduce(
    (total, item) => total + item.quantity * item.unitCost,
    0
  );

  const lowStockCount = benchStock.filter(
    (item) => getStockStatus(item) === "low"
  ).length;

  const outOfStockCount = benchStock.filter(
    (item) => getStockStatus(item) === "out"
  ).length;

  useEffect(() => {
    if (!loaded || storageError) return;
    const url = new URL(window.location.href);
    if (url.searchParams.get("from") !== "estimate" || url.searchParams.get("action") !== "create-material") return;
    url.searchParams.delete("from");
    url.searchParams.delete("action");
    window.history.replaceState(window.history.state, "", url);
    openNewItemForm(true);
    requestAnimationFrame(() => document.getElementById("item-name")?.focus());
  }, [loaded, storageError]);

  function openNewItemForm(forEstimate = false) {
    setEditingId(null);
    setDraft({ ...createEmptyDraft(), estimatedMaterial: forEstimate });
    setFormError(null);
    setShowForm(true);
  }

  function chooseStarterMaterial(material: StarterMaterial) {
    const existing = estimatedMaterials.find(item => item.sku.trim().toUpperCase() === material.sku);
    if (existing) {
      if (estimateEntry) {
        estimateEntry.onSaved(existing.id, existing.name);
      } else {
        openEditForm(existing);
      }
      return;
    }

    setDraft({
      ...createEmptyDraft(),
      estimatedMaterial: true,
      name: material.hardwood ? "" : material.name,
      sku: material.sku,
      category: material.category,
      unit: material.unit,
      hardwood: material.hardwood,
      unitCost: "",
    });
    setFormError(null);
    requestAnimationFrame(() => document.getElementById("item-unit-cost")?.focus());
  }

  function openEditForm(item: InventoryItem) {
    setEditVersion(sharedCatalog.data?.items.find(x=>x.id===item.id)?.revision);
    setEditingId(item.id);
    const generated = item.estimatedMaterial
      ? describeHardwoodMaterial(item.hardwood)
      : describeBrowserHardwood(item.hardwood, item.location);

    setDraft({
      name: item.name === generated?.description ? "" : item.name,
      hardwood: generated && item.hardwood ? item.hardwood : null,
      estimatedMaterial: item.estimatedMaterial === true,
      sku: item.sku,
      category: item.category,
      quantity: String(item.quantity),
      unit: item.unit,
      unitCost: String(item.unitCost),
      reorderLevel: String(item.reorderLevel),
      supplier: item.supplier,
      location: item.location,
      notes: item.notes,
      materialProfileId: item.material?.profileId ?? "manual",
      pieces: item.material ? String(item.material.pieces) : "1",
      dimensions: item.material
        ? {
            A: item.material.dimensions.A === null ? "" : String(item.material.dimensions.A),
            B: item.material.dimensions.B === null ? "" : String(item.material.dimensions.B),
            C: item.material.dimensions.C === null ? "" : String(item.material.dimensions.C),
            D: item.material.dimensions.D === null ? "" : String(item.material.dimensions.D),
          }
        : emptyMeasurements(),
    });

    setFormError(null);
    setShowForm(true);
  }

  function closeForm() {
    setShowForm(false);
    setEditingId(null);
    setDraft(createEmptyDraft());
    setFormError(null);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (storageError) {
      return;
    }

    if (hardwood && !hardwoodPreview) {
      setFormError(estimatedMaterial
        ? "Choose a hardwood species, thickness, grade, and cut."
        : "Choose a hardwood species, thickness, grade, cut, and storage location.");
      return;
    }
    const name = hardwoodPreview?.name ?? draft.name.trim();
    const sku = hardwoodPreview?.sku ?? draft.sku.trim();

    if (sku && (estimatedMaterial || hardwoodPreview) && items.some((item) =>
      item.id !== editingId && Boolean(item.estimatedMaterial) === estimatedMaterial && item.sku.trim().toUpperCase() === sku.toUpperCase()
    )) {
      setFormError("A material already uses this SKU. Select or edit the existing material.");
      return;
    }

    if (!name) {
      setFormError("Enter an item name.");
      return;
    }

    if (estimatedMaterial && !draft.unitCost.trim()) {
      setFormError("Enter the material's price per unit.");
      return;
    }

    const quantity = estimatedMaterial ? 0 : Number(draft.quantity);
    const unitCost = Number(draft.unitCost);
    const reorderLevel = estimatedMaterial ? 0 : Number(draft.reorderLevel);
    const location = estimatedMaterial ? "" : draft.location.trim();

    if (
      !Number.isFinite(quantity) ||
      quantity < 0 ||
      !Number.isFinite(unitCost) ||
      unitCost < 0 ||
      !Number.isFinite(reorderLevel) ||
      reorderLevel < 0
    ) {
      setFormError(
        "Quantity, unit cost, and reorder level must be valid non-negative numbers."
      );
      return;
    }

    const anyDimensionsEntered = Boolean(
      !estimatedMaterial && selectedProfile?.fields.some((field) => draft.dimensions[field.key].trim() !== "")
    );
    if (anyDimensionsEntered && (calculation.error || !calculation.result)) {
      setFormError(calculation.error ?? "Complete the material measurements or clear the entered dimensions.");
      return;
    }
    if (anyDimensionsEntered && calculation.result && draft.unit !== selectedProfile?.outputUnit) {
      setFormError("The selected unit does not match the material profile. Select the calculated unit or use the calculated quantity.");
      return;
    }
    const material: MaterialSnapshot | undefined = anyDimensionsEntered && calculation.result && selectedProfile
      ? {
          profileId: selectedProfile.id,
          profileName: selectedProfile.name,
          pieces: calculation.result.pieces,
          dimensions: calculation.result.dimensions,
          calculatedPerPiece: calculation.result.perPiece,
          calculatedTotal: calculation.result.total,
          outputUnit: selectedProfile.outputUnit,
          formula: selectedProfile.formula,
          fieldDefinitions: selectedProfile.fields.map((field) => ({ ...field })),
        }
      : undefined;

    const now = new Date().toISOString();

    if(estimatedMaterial){
      if(!sharedCatalog.data){setFormError(sharedCatalog.error||"Wait for the shared catalog to load.");return;}
      const id=editingId??crypto.randomUUID();
      try{
        await sharedCatalog.save(editingId?"edit":"create",[{id,name,sku,category:draft.category,unit:draft.unit,
          unitCost,supplier:draft.supplier.trim(),notes:draft.notes.trim(),hardwood:hardwood??undefined,
          revision:editingId?editVersion:undefined,estimatedMaterial:true}]);
        if(estimateEntry)estimateEntry.onSaved(id,name);else closeForm();
      }catch(e){setFormError(e instanceof Error?e.message:"Catalog save failed.");}
      return;
    }
    if (editingId) {
      setItems((current) =>
        current.map((item) =>
          item.id === editingId
            ? {
                ...item,
                name,
                sku,
                hardwood: hardwood ?? undefined,
                category: draft.category,
                quantity,
                unit: draft.unit,
                unitCost,
                reorderLevel,
                supplier: draft.supplier.trim(),
                location,
                estimatedMaterial: estimatedMaterial ? true : undefined,
                notes: draft.notes.trim(),
                material,
                updatedAt: now,
              }
            : item
        )
      );
    } else {
      const newItem: InventoryItem = {
        id: crypto.randomUUID(),
        name,
        sku,
        hardwood: hardwood ?? undefined,
        category: draft.category,
        quantity,
        unit: draft.unit,
        unitCost,
        reorderLevel,
        supplier: draft.supplier.trim(),
        location,
        estimatedMaterial: estimatedMaterial ? true : undefined,
        notes: draft.notes.trim(),
        material,
        createdAt: now,
        updatedAt: now,
      };


      setItems((current) => [newItem, ...current]);
    }

    closeForm();
  }

function deleteItem(item: InventoryItem) {
  if(item.estimatedMaterial){
    if(window.confirm("Archive "+item.name+" for this workspace? Existing estimates will keep their saved details.")){
      void sharedCatalog.save("archive",[item]).then(()=>{if(editingId===item.id)closeForm()}).catch(e=>window.alert(e.message));
    }
    return;
  }
  // Protect historical stock movements from being orphaned.
  try {
    const savedMovementData = window.localStorage.getItem(
      movementsKey
    );

    if (savedMovementData !== null) {
      const parsedMovements: unknown = JSON.parse(savedMovementData);

      if (!Array.isArray(parsedMovements)) {
        throw new Error("Stock movement data is not a valid list.");
      }

      const hasHistory = parsedMovements.some((movement: unknown) => {
        if (
          typeof movement !== "object" ||
          movement === null ||
          !("itemId" in movement) ||
          typeof movement.itemId !== "string"
        ) {
          // If a record cannot be identified safely, block deletion.
          return true;
        }

        return movement.itemId === item.id;
      });

      if (hasHistory) {
        window.alert(
          `Cannot delete "${item.name}" because it has stock movement history. ` +
            "Its history must be preserved. An Archive feature can be added later."
        );
        return;
      }
    }
  } catch (error) {
    console.error(
      "Could not verify inventory stock history:",
      error
    );

    window.alert(
      "The stock history could not be verified safely. The item has not been deleted."
    );

    return;
  }

  const confirmed = window.confirm(
    `Delete "${item.name}" from your inventory? This cannot be undone.`
  );

  if (!confirmed) {
    return;
  }

  setItems((current) =>
    current.filter((existing) => existing.id !== item.id)
  );

  if (editingId === item.id) {
    closeForm();
  }
}

  const inventoryHeader = !estimateEntry && (
      <>
        <ModuleHeader
          module={moduleDefinition}
          actions={
            <div className="flex flex-wrap gap-2">
              <a href="/inventory/register" className={`${primaryButtonClass} px-5 py-3`}>+ Add Live Inventory Item</a>
            <button
              type="button"
              onClick={() => {
                openNewItemForm(true);
                window.requestAnimationFrame(() => {
                  document.getElementById("inventory-item-editor")?.scrollIntoView({
                    behavior: "smooth",
                    block: "start",
                  });
                });
              }}
              disabled={!loaded || Boolean(storageError)}
              className={`${primaryButtonClass} px-5 py-3`}
            >
              + Add Estimated Material
            </button>
            </div>
          }
        />
        {storageError && (
          <div
            role="alert"
            className="rounded-2xl border border-red-700/60 bg-red-950/40 p-4 text-sm leading-6 text-red-200"
          >
            <p className="font-semibold">Inventory storage needs attention</p>
            <p className="mt-1">{storageError}</p>
          </div>
        )}

        {/* Summary cards */}
        <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <MetricCard
            label="Browser stock items"
            value={benchStock.length}
            detail="Unique recorded items"
            color={moduleDefinition.color}
          />

          <MetricCard
            label="Inventory value"
            value={formatCurrency(inventoryValue)}
            detail="Quantity × unit cost"
            color={moduleDefinition.color}
          />

          <MetricCard
            label="Low stock"
            value={lowStockCount}
            detail="At or below reorder level"
            color={moduleDefinition.color}
          />

          <MetricCard
            label="Out of stock"
            value={outOfStockCount}
            detail="Quantity is zero"
            color={moduleDefinition.color}
          />
        </section>

        {/* Profile library. Custom definitions are browser-local in this UI phase. */}
        <section className="rounded-2xl border border-[#294B6C] bg-[#0C2036] p-5 sm:p-6" aria-label="Material profile library">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#D88748]">Material intelligence</p>
              <h2 className="mt-1 text-xl font-semibold text-white">Material profiles</h2>
              <p className="mt-2 max-w-3xl text-sm leading-6 text-[#A9C3D9]">
                Start with industry-specific measurement rules or create your own formulas. Profiles determine the fields and calculated unit when adding an item.
              </p>
            </div>
            <button
              type="button"
              className={secondaryButtonClass}
              onClick={startNewProfile}
              disabled={!profilesLoaded || Boolean(profileStorageError)}
            >
              {showProfileBuilder && !editingProfileId ? "Close profile builder" : "+ Create custom profile"}
            </button>
          </div>
          <div className="mt-4 flex flex-wrap gap-2">
            {profiles.filter((profile) => profile.id !== "manual").map((profile) => (
              <span key={profile.id} className="inline-flex items-center gap-2 rounded-full border border-[#355979] bg-[#10263E] px-3 py-1.5 text-xs text-[#D5E9FB]">
                <span className="h-1.5 w-1.5 rounded-full bg-[#D88748]" />
                {profile.name}<span className="text-[#93B1CB]">· {profile.outputUnit}</span>
                {profile.custom && (
                  <button
                    type="button"
                    onClick={() => editCustomProfile(profile)}
                    disabled={!profilesLoaded || Boolean(profileStorageError)}
                    aria-label={`Edit custom material profile ${profile.name}`}
                    className="ml-1 rounded-md border border-[#7B5A3B] bg-[#33271F] px-2 py-0.5 text-xs font-semibold text-[#F5C99F] transition hover:bg-[#573A28] disabled:opacity-50"
                  >
                    Edit
                  </button>
                )}
              </span>
            ))}
          </div>
          {profileStorageError && <p role="alert" className="mt-4 text-sm text-red-300">{profileStorageError}</p>}
          {profileNotice && <p role="status" className="mt-4 text-sm text-emerald-300">{profileNotice}</p>}

          {showProfileBuilder && (
            <div id="material-profile-editor" className="mt-6 scroll-mt-8 space-y-5 rounded-xl border border-[#355979] bg-[#091B2D] p-5">
              <div>
                <h3 className="text-lg font-semibold text-white">
                  {editingProfileId ? "Edit custom material profile" : "Create a custom material profile"}
                </h3>
                <p className="mt-1 text-sm text-[#A9C3D9]">Use variables A-D in a mathematical formula. Only +, -, ×, ÷, and parentheses are permitted; no executable code.</p>
                {editingProfileId && (
                  <p className="mt-2 text-xs leading-5 text-[#F5C99F]">
                    Editing preserves this profile&apos;s identity. Existing items keep their saved
                    measurements, formulas, and stock quantities; changing measuring rules affects
                    future calculations. Corrected profile names also update linked item labels.
                  </p>
                )}
              </div>
              <div className="grid gap-4 md:grid-cols-3">
                <div>
                  <label className={labelClass} htmlFor="profile-name">Profile name *</label>
                  <input id="profile-name" className={fieldClass} maxLength={80} value={customDraft.name} onChange={(event) => setCustomDraft((current) => ({ ...current, name: event.target.value }))} placeholder="e.g. Live-edge timber" />
                </div>
                <div>
                  <label className={labelClass} htmlFor="profile-category">Default category</label>
                  <select id="profile-category" className={fieldClass} value={customDraft.category} onChange={(event) => setCustomDraft((current) => ({ ...current, category: event.target.value as InventoryCategory }))}>
                    {INVENTORY_CATEGORIES.map((category) => <option key={category} value={category}>{category}</option>)}
                  </select>
                </div>
                <div>
                  <label className={labelClass} htmlFor="profile-output-unit">Calculated inventory unit</label>
                  <select id="profile-output-unit" className={fieldClass} value={customDraft.outputUnit} onChange={(event) => setCustomDraft((current) => ({ ...current, outputUnit: event.target.value as InventoryUnit }))}>
                    {INVENTORY_UNITS.map((unit) => <option key={unit} value={unit}>{unit}</option>)}
                  </select>
                </div>
              </div>
              <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
                {DIMENSION_KEYS.map((key) => (
                  <div key={key} className="rounded-xl border border-[#294B6C] bg-[#10263E] p-3">
                    <p className="text-xs font-bold uppercase tracking-wider text-[#F0A86F]">Variable {key}</p>
                    <label className="mt-3 block text-xs text-[#D1E4F5]" htmlFor={`profile-field-${key}`}>Measurement name</label>
                    <input id={`profile-field-${key}`} className={fieldClass} maxLength={60} placeholder="Leave blank to disable" value={customDraft.fields[key].label} onChange={(event) => setCustomDraft((current) => ({ ...current, fields: { ...current.fields, [key]: { ...current.fields[key], label: event.target.value } } }))} />
                    <label className="mt-3 block text-xs text-[#D1E4F5]" htmlFor={`profile-unit-${key}`}>Display unit</label>
                    <input id={`profile-unit-${key}`} className={fieldClass} maxLength={20} placeholder="in, ft, mm..." value={customDraft.fields[key].unit} onChange={(event) => setCustomDraft((current) => ({ ...current, fields: { ...current.fields, [key]: { ...current.fields[key], unit: event.target.value } } }))} />
                  </div>
                ))}
              </div>
              <div className="grid gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
                <div>
                  <label className={labelClass} htmlFor="profile-formula">Formula for one piece *</label>
                  <input id="profile-formula" className={`${fieldClass} font-mono`} maxLength={120} value={customDraft.formula} onChange={(event) => setCustomDraft((current) => ({ ...current, formula: event.target.value }))} placeholder="A * B * C / 12" />
                  <p className="mt-2 text-xs text-[#8DAAC3]">Example: A=thickness (in), B=width (in), C=length (ft). Formula A * B * C / 12 gives board feet.</p>
                </div>
                <div>
                  <label className={labelClass} htmlFor="profile-description">Description</label>
                  <input id="profile-description" className={fieldClass} maxLength={240} value={customDraft.description} onChange={(event) => setCustomDraft((current) => ({ ...current, description: event.target.value }))} placeholder="How this profile is measured" />
                </div>
              </div>
              {customProfileError && <p role="alert" className="text-sm text-red-300">{customProfileError}</p>}
              <div className="flex flex-wrap gap-3">
                <button type="button" className={primaryButtonClass} onClick={saveCustomProfile}>
                  {editingProfileId ? "Save profile changes" : "Save custom profile"}
                </button>
                <button type="button" className={secondaryButtonClass} onClick={closeProfileBuilder}>Cancel</button>
              </div>
              <p className="text-xs leading-5 text-[#8DAAC3]">Custom profiles are stored in this browser for now. Formula versions are captured with inventory item specifications; permanent database storage comes with migration 012.</p>
            </div>
          )}
        </section>

        {/* Inventory toolbar */}
        <section className="rounded-2xl border border-[#294B6C] bg-[#0C2036] p-5 sm:p-6">
          <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#D88748]">
                Inventory catalog
              </p>
              <h2 className="mt-1 text-xl font-semibold text-white">
                Inventory records
              </h2>
              <p className="mt-1 text-sm text-[#A9C3D9]">
                {loaded
                  ? `${filteredItems.length} of ${benchStock.length} items`
                  : "Loading inventory…"}
              </p>
            </div>

          </div>

          <div className="mt-5 grid gap-3 md:grid-cols-3">
            <div className="md:col-span-1">
              <label htmlFor="inventory-search" className={labelClass}>
                Search inventory
              </label>

              <input
                id="inventory-search"
                type="search"
                value={searchTerm}
                onChange={(event) => setSearchTerm(event.target.value)}
                placeholder="Name, SKU, supplier, location…"
                className={fieldClass}
              />
            </div>

            <div>
              <label htmlFor="inventory-category" className={labelClass}>
                Category
              </label>

              <select
                id="inventory-category"
                value={categoryFilter}
                onChange={(event) =>
                  setCategoryFilter(
                    event.target.value as InventoryCategory | "All"
                  )
                }
                className={fieldClass}
              >
                <option value="All">All categories</option>

                {INVENTORY_CATEGORIES.map((category) => (
                  <option key={category} value={category}>
                    {category}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="inventory-stock" className={labelClass}>
                Stock status
              </label>

              <select
                id="inventory-stock"
                value={stockFilter}
                onChange={(event) =>
                  setStockFilter(event.target.value as StockFilter | "all")
                }
                className={fieldClass}
              >
                <option value="all">All stock levels</option>
                <option value="low">Low stock</option>
                <option value="out">Out of stock</option>
              </select>
            </div>
          </div>
        </section>

      </>
  );

  const itemEditor = (showForm || estimateEntry) && (
          <section
            id="inventory-item-editor"
            className="scroll-mt-8 rounded-2xl border border-[#294B6C] bg-[#0C2036] p-5 md:p-7"
          >
            <div className="mb-6">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#D88748]">
                {editingId ? "Update record" : "New record"}
              </p>

              <h2 className="mt-2 text-xl font-semibold text-[#E8F2FF]">
                {estimatedMaterial ? (editingId ? "Edit estimated material" : "Add estimated material") : (editingId ? "Edit stock item" : "Add bench stock")}
              </h2>

              <p className="mt-2 text-sm leading-6 text-[#A9C3D9]">
                {estimatedMaterial
                  ? "Save a material and its unit cost for quoting. Enter the quantity needed on the estimate."
                  : "Record the stock quantity, location, and cost."}
              </p>
            </div>

            {estimatedMaterial && !editingId && <div className="mb-5">
              <StarterMaterialLibrary onSelect={chooseStarterMaterial} />
            </div>}
            <form onSubmit={handleSubmit} className="space-y-6">
              {estimatedMaterial&&<p role="status" className="text-sm text-[#B9D4EE]">{sharedCatalog.error||(sharedCatalog.busy?"Saving…":!sharedCatalog.data?"Loading shared catalog…":!sharedCatalog.data.manage?"Owner or admin access is needed to save materials.":editingId?"Changes are shared. Create a new material to change the SKU or unit.":"Saved to this workspace. Blank SKUs are generated automatically.")}</p>}
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <label className={labelClass}>
                  Item type
                  <select className={fieldClass} value={hardwood ? "hardwood" : "standard"} onChange={(event) => {
                    const useHardwood = event.target.value === "hardwood";
                    setDraft((current) => ({
                      ...current,
                      hardwood: useHardwood ? { ...emptyHardwood } : null,
                      name: current.name || hardwoodPreview?.name || "",
                      sku: hardwoodPreview?.sku ?? current.sku,
                    }));
                    setFormError(null);
                  }}>
                    <option value="standard">Standard inventory item</option>
                    <option value="hardwood">Hardwood lumber</option>
                  </select>
                </label>
                {hardwood && <>
                  <label className={labelClass}>
                    Wood species
                    <select className={fieldClass} required value={hardwood.species}
                      onChange={(event) => setHardwoodField("species", event.target.value)}>
                      <option value="" disabled>Choose species</option>
                      {hardwoodSpecies.map(([code, label]) => <option key={code} value={code}>{label}</option>)}
                      <option value="other">Other (type a species)</option>
                    </select>
                  </label>
                  {hardwood.species === "other" && <label className={labelClass}>
                    Custom species
                    <input className={fieldClass} required maxLength={80} value={hardwood.customSpecies}
                      onChange={(event) => setHardwoodField("customSpecies", event.target.value)} />
                  </label>}
                  <label className={labelClass}>
                    Raw thickness
                    <select className={fieldClass} required value={hardwood.thickness}
                      onChange={(event) => setHardwoodField("thickness", event.target.value)}>
                      <option value="" disabled>Choose thickness</option>
                      {hardwoodThicknesses.map((value) => <option key={value}>{value}</option>)}
                    </select>
                  </label>
                  <label className={labelClass}>
                    Grade
                    <select className={fieldClass} required value={hardwood.grade}
                      onChange={(event) => setHardwoodField("grade", event.target.value)}>
                      <option value="" disabled>Choose grade</option>
                      {hardwoodGrades.map(({ code, label }) => <option key={code} value={code}>{label}</option>)}
                    </select>
                  </label>
                  <label className={labelClass}>
                    Cut
                    <select className={fieldClass} required value={hardwood.cut}
                      onChange={(event) => setHardwoodField("cut", event.target.value)}>
                      <option value="" disabled>Choose cut</option>
                      {hardwoodCuts.map(({ code, label }) => <option key={code} value={code}>{label}</option>)}
                    </select>
                  </label>
                </>}
                <div>
                  <label htmlFor="item-name" className={labelClass}>
                    {hardwood ? "Item name override (optional)" : "Item name *"}
                  </label>

                  <input
                    id="item-name"
                    required={!hardwood}
                    autoFocus
                    value={draft.name}
                    onChange={(event) =>
                      setDraft({ ...draft, name: event.target.value })
                    }
                    placeholder={hardwood ? hardwoodPreview?.description ?? "Generated from selections" : "e.g. Cedar elm slab"}
                    className={fieldClass}
                  />
                  {hardwoodPreview && draft.name.trim() && (
                    <p className="mt-1.5 text-xs text-[#8DAAC3]">{hardwoodPreview.description}</p>
                  )}
                </div>

                <div>
                  <label htmlFor="item-sku" className={labelClass}>
                    {hardwood ? "Generated SKU" : "SKU / Item code"}
                  </label>

                  <input
                    id="item-sku"
                    readOnly={Boolean(hardwood)}
                    value={hardwood ? hardwoodPreview?.sku ?? "" : draft.sku}
                    onChange={(event) =>
                      setDraft({ ...draft, sku: event.target.value })
                    }
                    placeholder={hardwood ? "Complete the hardwood selections" : "e.g. LUM-001"}
                    className={fieldClass}
                  />
                </div>

                <div>
                  <label htmlFor="item-category" className={labelClass}>
                    Category *
                  </label>

                  <select
                    id="item-category"
                    value={draft.category}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        category: event.target.value as InventoryCategory,
                      })
                    }
                    className={fieldClass}
                  >
                    {INVENTORY_CATEGORIES.map((category) => (
                      <option key={category} value={category}>
                        {category}
                      </option>
                    ))}
                  </select>
                </div>

                {!estimatedMaterial && <div>
                  <label htmlFor="item-quantity" className={labelClass}>
                    Quantity on hand *
                  </label>

                  <input
                    id="item-quantity"
                    type="number"
                    min="0"
                    step="any"
                    required
                    value={draft.quantity}
                    onChange={(event) =>
                      setDraft({ ...draft, quantity: event.target.value })
                    }
                    className={fieldClass}
                  />
                </div>}

                <div>
                  <label htmlFor="item-unit" className={labelClass}>
                    Unit of measure *
                  </label>

                  <select
                    id="item-unit"
                    value={draft.unit}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        unit: event.target.value as InventoryUnit,
                      })
                    }
                    className={fieldClass}
                  >
                    {INVENTORY_UNITS.map((unit) => (
                      <option key={unit} value={unit}>
                        {unit}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="item-unit-cost" className={labelClass}>
                    Cost per unit ($) *
                  </label>

                  <input
                    id="item-unit-cost"
                    type="number"
                    min="0"
                    step="0.01"
                    required
                    value={draft.unitCost}
                    onChange={(event) =>
                      setDraft({ ...draft, unitCost: event.target.value })
                    }
                    className={fieldClass}
                  />
                  {estimateEntry && priceBookSku && <div className="mt-2">
                    <MaterialPricePicker key={JSON.stringify([estimateEntry.workspaceId, priceBookSku, draft.unit])}
                      workspaceId={estimateEntry.workspaceId}
                      material={{ sku: priceBookSku, unit: draft.unit, unitCost: Number(draft.unitCost) }}
                      disabled={false} fillPrice onAdd={(price, supplier) => {
                        if (price !== undefined) {
                          setDraft(current => ({ ...current, unitCost: price, supplier: supplier ?? current.supplier }));
                        }
                      }} />
                  </div>}
                </div>

                {!estimatedMaterial && <div>
                  <label htmlFor="item-reorder" className={labelClass}>
                    Reorder level
                  </label>

                  <input
                    id="item-reorder"
                    type="number"
                    min="0"
                    step="any"
                    required
                    value={draft.reorderLevel}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        reorderLevel: event.target.value,
                      })
                    }
                    className={fieldClass}
                  />

                  <p className="mt-1.5 text-xs text-[#8DAAC3]">
                    Receive a low-stock warning at or below this quantity.
                  </p>
                </div>}

                <div>
                  <label htmlFor="item-supplier" className={labelClass}>
                    Supplier
                  </label>

                  <input
                    id="item-supplier"
                    value={draft.supplier}
                    onChange={(event) =>
                      setDraft({ ...draft, supplier: event.target.value })
                    }
                    placeholder="Supplier or vendor name"
                    className={fieldClass}
                  />
                </div>

                {!estimatedMaterial && <div>
                  <label htmlFor="item-location" className={labelClass}>
                    Storage location
                  </label>

                  {hardwood ? (
                    <select id="item-location" className={fieldClass} required
                      value={hardwoodLocations.some(({ name }) => name === draft.location) ? draft.location : ""}
                      onChange={(event) => setDraft({ ...draft, location: event.target.value })}>
                      <option value="" disabled>Choose location</option>
                      {hardwoodLocations.map(({ code, name }) => <option key={code} value={name}>{name}</option>)}
                    </select>
                  ) : <input
                    id="item-location"
                    value={draft.location}
                    onChange={(event) =>
                      setDraft({ ...draft, location: event.target.value })
                    }
                    placeholder="e.g. Lumber rack A"
                    className={fieldClass}
                  />}
                </div>}
              </div>

              {!estimatedMaterial && <section className="rounded-xl border border-[#355979] bg-[#091B2D] p-4 sm:p-5" aria-label="Material specifications and calculator">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#D88748]">Measurement engine</p>
                    <h3 className="mt-1 text-lg font-semibold text-white">Material specifications &amp; calculator</h3>
                    <p className="mt-1 text-sm text-[#A9C3D9]">Select a profile to see the appropriate measurement fields and automatic units.</p>
                  </div>
                  <span className="rounded-full border border-[#7B5A3B] bg-[#33271F] px-3 py-1 text-xs text-[#F5C99F]">Interface preview</span>
                </div>
                <div className="mt-5 grid gap-4 lg:grid-cols-2">
                  <div>
                    <label className={labelClass} htmlFor="item-material-profile">Material profile</label>
                    <select
                      id="item-material-profile" className={fieldClass}
                      value={selectedProfile?.id ?? "manual"}
                      onChange={(event) => selectMaterialProfile(event.target.value)}
                    >
                      <optgroup label="Standard profiles">
                        {MATERIAL_PROFILES.map((profile) => <option key={profile.id} value={profile.id}>{profile.name} &middot; {profile.outputUnit}</option>)}
                      </optgroup>
                      {customProfiles.length > 0 && (
                        <optgroup label="Your custom profiles">
                          {customProfiles.map((profile) => <option key={profile.id} value={profile.id}>{profile.name} &middot; {profile.outputUnit}</option>)}
                        </optgroup>
                      )}
                    </select>
                    {selectedProfile && <p className="mt-2 text-xs leading-5 text-[#8DAAC3]">{selectedProfile.description}</p>}
                  </div>
                  <div className="rounded-xl border border-[#294B6C] bg-[#10263E] p-4">
                    <p className="text-xs font-semibold uppercase tracking-wider text-[#F0A86F]">Default measurement</p>
                    <p className="mt-2 text-lg font-semibold text-white">{selectedProfile?.outputUnit ?? "each"}</p>
                    <p className="mt-1 text-xs text-[#A9C3D9]">
                      {selectedProfile?.fields.length ? `Formula per piece: ${selectedProfile.formula}` : "No dimensional formula. Enter stock quantity manually."}
                    </p>
                  </div>
                </div>
                {selectedProfile && selectedProfile.fields.length > 0 && (
                  <>
                    <div className="mt-5 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                      {selectedProfile.fields.map((field) => (
                        <div key={field.key}>
                          <label className={labelClass} htmlFor={`material-${field.key}`}>
                            {field.label} ({field.unit || "unit"}){field.required ? " *" : " (optional)"}
                          </label>
                          <input
                            id={`material-${field.key}`} type="number" min="0" step="any"
                            className={fieldClass} placeholder={`Variable ${field.key}`}
                            value={draft.dimensions[field.key]}
                            onChange={(event) => setDraft((current) => ({ ...current, dimensions: { ...current.dimensions, [field.key]: event.target.value } }))}
                          />
                        </div>
                      ))}
                      <div>
                        <label className={labelClass} htmlFor="material-pieces">Matching pieces *</label>
                        <input id="material-pieces" type="number" min="1" max="1000000" step="1" className={fieldClass} value={draft.pieces} onChange={(event) => setDraft((current) => ({ ...current, pieces: event.target.value }))} />
                      </div>
                    </div>
                    <div className="mt-5 grid gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
                      <div className="rounded-xl border border-[#294B6C] bg-[#10263E] p-4" aria-live="polite">
                        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-[#D88748]">Live material calculation</p>
                        {calculation.result ? (
                          <>
                            <div className="mt-3 grid gap-3 sm:grid-cols-2">
                              <div>
                                <p className="text-xs text-[#8DAAC3]">Quantity per piece</p>
                                <p className="mt-1 text-2xl font-semibold text-white">{formatQuantity(calculation.result.perPiece)} <span className="text-sm text-[#A9C3D9]">{selectedProfile.outputUnit}</span></p>
                              </div>
                              <div>
                                <p className="text-xs text-[#8DAAC3]">Total for {calculation.result.pieces} piece(s)</p>
                                <p className="mt-1 text-2xl font-semibold text-[#F0A86F]">{formatQuantity(calculation.result.total)} <span className="text-sm text-[#A9C3D9]">{selectedProfile.outputUnit}</span></p>
                              </div>
                            </div>
                            {estimatedCalculatedCost !== null && Number.isFinite(estimatedCalculatedCost) && (
                              <p className="mt-3 text-sm text-[#A9C3D9]">At {formatCurrency(Number(draft.unitCost) || 0)} / {selectedProfile.outputUnit}: <strong className="text-white">{formatCurrency(estimatedCalculatedCost)}</strong></p>
                            )}
                          </>
                        ) : (
                          <p className="mt-3 text-sm text-[#A9C3D9]">{calculation.error ?? "Enter the required measurements to preview the quantity."}</p>
                        )}
                      </div>
                      <div className="flex flex-col justify-center gap-3 rounded-xl border border-[#294B6C] bg-[#10263E] p-4">
                        <button type="button" className={primaryButtonClass} disabled={!calculation.result} onClick={applyCalculatedQuantity}>
                          Use calculated quantity
                        </button>
                        <p className="text-xs leading-5 text-[#8DAAC3]">Updates the Quantity on hand field above. You decide when to apply the result; measurements are retained for reference.</p>
                        {calculation.result && Number.isFinite(Number(draft.quantity)) && Math.abs(Number(draft.quantity) - roundQuantity(calculation.result.total)) > 0.0001 && (
                          <p className="text-xs text-amber-300">Calculated total differs from current stock quantity. This is expected when some material has already been consumed.</p>
                        )}
                      </div>
                    </div>
                    <p className="mt-3 text-xs leading-5 text-[#8DAAC3]">For pieces with different dimensions (such as unique slabs), create separate inventory entries until lot-level tracking is added.</p>
                  </>
                )}
                {selectedProfile && selectedProfile.fields.length === 0 && (
                  <p className="mt-4 rounded-xl border border-[#294B6C] bg-[#10263E] p-4 text-sm text-[#A9C3D9]">This profile uses manual inventory quantities. Select the appropriate unit and enter Quantity on hand above.</p>
                )}
              </section>}

              <div>
                <label htmlFor="item-notes" className={labelClass}>
                  Notes
                </label>

                <textarea
                  id="item-notes"
                  rows={3}
                  value={draft.notes}
                  onChange={(event) =>
                    setDraft({ ...draft, notes: event.target.value })
                  }
                  placeholder="Species, dimensions, finish, purchase details, or other notes..."
                  className={fieldClass}
                />
              </div>

              {formError && (
                <p role="alert" className="text-sm text-red-300">
                  {formError}
                </p>
              )}

              <div className="flex flex-wrap gap-3 border-t border-[#294B6C] pt-5">
                <button type="submit" className={primaryButtonClass}>
                  {editingId ? "Save changes" : estimatedMaterial ? "Save estimated material" : "Add bench stock"}
                </button>

                {!estimateEntry && <button
                  type="button"
                  onClick={closeForm}
                  className={secondaryButtonClass}
                >
                  Cancel
                </button>}
              </div>
            </form>
          </section>
  );

  if (estimateEntry) {
    if (storageError || profileStorageError) return <p role="alert">{storageError || profileStorageError}</p>;
    if (!loaded || !profilesLoaded) return <p role="status">Loading Inventory…</p>;
    return itemEditor;
  }

  return (
    <ModulePage>
      <div className="mx-auto max-w-[1600px] space-y-8">
        {inventoryHeader}
        <LiveStockByLocation workspaceId={workspaceId} />
        <p className="text-sm text-[#A9C3D9]">Live stock above is shared. Browser bench inventory and custom profile drafts below are private to this user and workspace; legacy browser records are preserved but not automatically imported.</p>
        {itemEditor}
        <section className="space-y-3 rounded-2xl border border-[#294B6C] bg-[#0C2036] p-5">
          <h2 className="text-xl font-semibold">Estimate Materials</h2>
          <CatalogControls key={sharedCatalog.data?.workspaceId} catalog={sharedCatalog} local={localItems}/>
          <p className="text-sm text-[#A9C3D9]">Open Add Estimated Material to browse the starter library or add your own material.</p>
          {!estimatedMaterials.length && <p className="text-sm text-[#A9C3D9]">No active shared materials.</p>}
          {estimatedMaterials.length > 0 && <ul className="divide-y divide-[#244A6A]">
            {estimatedMaterials.map((item) => (
              <li key={item.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div>
                  <p className="font-medium">{item.name}</p>
                  <p className="text-sm text-[#A9C3D9]">
                    {[item.sku, item.supplier, `${formatCurrency(item.unitCost)} / ${item.unit}`].filter(Boolean).join(" · ")}
                  </p>
                </div>
                <div className="flex gap-2">
                  <button type="button" className={secondaryButtonClass} onClick={() => {
                    openEditForm(item);
                    requestAnimationFrame(() => document.getElementById("inventory-item-editor")?.scrollIntoView());
                  }} disabled={Boolean(storageError)} aria-label={`Edit ${item.name}`}>Edit</button>
                  <button type="button" className={secondaryButtonClass} onClick={() => deleteItem(item)}
                    disabled={Boolean(storageError)} aria-label={`Archive ${item.name}`}>Archive</button>
                </div>
              </li>
            ))}
          </ul>}
        </section>
        {/* Browser stock list */}
        <section className="overflow-hidden rounded-2xl border border-[#294B6C] bg-[#0C2036]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#294B6C] px-5 py-3">
            <h2 className="text-xl font-semibold">Browser Stock</h2>
            <button type="button" className={secondaryButtonClass} disabled={!loaded || Boolean(storageError)} onClick={() => {
              openNewItemForm();
              requestAnimationFrame(() => document.getElementById("inventory-item-editor")?.scrollIntoView());
            }}>+ Add Bench Stock</button>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#294B6C] px-5 py-4">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#D88748]">
                Current stock
              </p>
              <h2 className="mt-1 text-xl font-semibold text-white">
                Current inventory
              </h2>

              <p className="mt-1 text-xs text-[#8DAAC3]">
                Estimated value is calculated from quantity and recorded unit
                cost.
              </p>
            </div>
          </div>

          {!loaded ? (
            <div className="px-5 py-12 text-center text-sm text-[#A9C3D9]">
              Loading inventory…
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="px-5 py-14 text-center">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#10263E] text-2xl text-[#D88748]">
                +
              </div>

              <h3 className="mt-4 text-lg font-semibold text-[#E8F2FF]">
                {benchStock.length === 0
                  ? "Your inventory starts here"
                  : "No matching items"}
              </h3>

              <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-[#A9C3D9]">
                {benchStock.length === 0
                  ? "Add your first material, supply, or finished product to start tracking what you have in the shop."
                  : "Try changing the search term or filters to find the items you are looking for."}
              </p>

              {benchStock.length === 0 && !storageError && (
                <button
                  type="button"
                  onClick={() => openNewItemForm()}
                  className={`${primaryButtonClass} mt-5`}
                >
                  Add your first item
                </button>
              )}

              {(searchTerm ||
                categoryFilter !== "All" ||
                stockFilter !== "all") && (
                <button
                  type="button"
                  onClick={() => {
                    setSearchTerm("");
                    setCategoryFilter("All");
                    setStockFilter("all");
                  }}
                  className={`${secondaryButtonClass} mt-5`}
                >
                  Clear filters
                </button>
              )}
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[900px] border-collapse text-left">
                <thead>
                  <tr className="bg-[#102B45] text-xs uppercase tracking-wide text-[#A9C3D9]">
                    <th className="px-5 py-3 font-semibold">Item</th>
                    <th className="px-5 py-3 font-semibold">Category</th>
                    <th className="px-5 py-3 font-semibold">Quantity</th>
                    <th className="px-5 py-3 font-semibold">Status</th>
                    <th className="px-5 py-3 font-semibold">Unit cost</th>
                    <th className="px-5 py-3 font-semibold">Value</th>
                    <th className="px-5 py-3 font-semibold">Supplier / location</th>
                    <th className="px-5 py-3 text-right font-semibold">Actions</th>
                  </tr>
                </thead>

                <tbody className="divide-y divide-[#244A6A]">
                  {filteredItems.map((item) => {
                    const status = getStockStatus(item);

                    return (
                      <tr
                        key={item.id}
                        className="align-top transition hover:bg-[#142E49]"
                      >
                        <td className="px-5 py-4">
                          <p className="font-medium text-[#E8F2FF]">
                            {item.name}
                          </p>

                          {item.sku && (
                            <p className="mt-1 text-xs text-[#8DAAC3]">
                              SKU: {item.sku}
                            </p>
                          )}
                          {item.material && (
                            <p className="mt-1 text-xs text-[#DDAA83]">
                              {item.material.profileName} · originally {formatQuantity(item.material.calculatedTotal)} {item.material.outputUnit} / {item.material.pieces} piece(s)
                            </p>
                          )}
                        </td>

                        <td className="px-5 py-4 text-sm text-[#A9C3D9]">
                          {item.category}
                        </td>

                        <td className="px-5 py-4">
                          <span className="font-medium text-[#E8F2FF]">
                            {item.quantity.toLocaleString("en-US", {
                              maximumFractionDigits: 4,
                            })}
                          </span>

                          <span className="ml-1.5 text-xs text-[#A9C3D9]">
                            {item.unit}
                          </span>
                        </td>

                        <td className="px-5 py-4">
                          <span
                            className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${
                              status === "out"
                                ? "bg-red-500/10 text-red-300 ring-1 ring-red-400/30"
                                : status === "low"
                                  ? "bg-amber-400/10 text-amber-300 ring-1 ring-amber-400/30"
                                  : "bg-emerald-500/10 text-emerald-300 ring-1 ring-emerald-400/30"
                            }`}
                          >
                            {getStockLabel(item)}
                          </span>
                        </td>

                        <td className="px-5 py-4 text-sm text-[#A9C3D9]">
                          {formatCurrency(item.unitCost)}
                        </td>

                        <td className="px-5 py-4 text-sm font-medium text-[#E8F2FF]">
                          {formatCurrency(item.quantity * item.unitCost)}
                        </td>

                        <td className="px-5 py-4 text-sm">
                          {item.supplier && (
                            <p className="text-[#C8DCEC]">{item.supplier}</p>
                          )}

                          {item.location && (
                            <p className="mt-1 text-xs text-[#8DAAC3]">
                              {item.location}
                            </p>
                          )}

                          {!item.supplier && !item.location && (
                            <span className="text-[#708CA5]">—</span>
                          )}
                        </td>

                        <td className="px-5 py-4">
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => openEditForm(item)}
                              disabled={Boolean(storageError)}
                              className="rounded-lg border border-[#355979] bg-[#10263E] px-3 py-1.5 text-xs font-medium text-[#D5E9FB] transition hover:bg-[#183552] disabled:opacity-50"
                              aria-label={`Edit ${item.name}`}
                            >
                              Edit
                            </button>

                            <button
                              type="button"
                              onClick={() => deleteItem(item)}
                              disabled={Boolean(storageError)}
                              className="rounded-lg border border-red-700/60 bg-red-950/20 px-3 py-1.5 text-xs font-medium text-red-300 transition hover:bg-red-900/30 disabled:opacity-50"
                              aria-label={`Delete ${item.name}`}
                            >
                              Delete
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {loaded && benchStock.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#294B6C] px-5 py-3 text-xs text-[#8DAAC3]">
              <span>
                Inventory is stored locally in this browser.
              </span>

              <span>
                Lasting records require a separate backup before changing
                browsers or clearing site data.
              </span>
            </div>
          )}
        </section>
        {/* Stock movements remain in the existing component, including purchase details and transaction history. */}
        <InventoryStockMovements
  storageKey={movementsKey}
  items={benchStock.map((item) => ({
    id: item.id,
    name: item.name,
    quantity: item.quantity,
    unit: item.unit,
  }))}
  disabled={Boolean(storageError)}
  onAdjustStock={(itemId, newQuantity) => {
    setItems((current) =>
      current.map((item) =>
        item.id === itemId && !item.estimatedMaterial
          ? {
              ...item,
              quantity: newQuantity,
              updatedAt: new Date().toISOString(),
            }
          : item
      )
    );
  }}
/>

        <p className="text-xs leading-5 text-[#8DAAC3]">
          Browser Stock value uses the recorded on-hand quantities and unit costs.
        </p>
      </div>
    </ModulePage>
  );
}

// Workspace material catalog 063
