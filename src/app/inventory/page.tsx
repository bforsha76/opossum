"use client";

import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";

import OpossumWorkspace from "@/components/OpossumWorkspace";

import InventoryStockMovements from "@/components/InventoryStockMovements";

const STORAGE_KEY = "opossum-inventory-v1";
const MOVEMENTS_STORAGE_KEY = "opossum-inventory-movements-v1";

const INVENTORY_CATEGORIES = [
  "Lumber",
  "Slabs",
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
    typeof item.updatedAt === "string"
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

const fieldClass =
  "mt-1 w-full rounded-xl border border-[#deded3] bg-white px-3 py-2.5 text-sm text-[#292c27] outline-none transition focus:border-[#858f72] focus:ring-2 focus:ring-[#858f72]/15";

const labelClass = "text-sm font-medium text-[#4f554a]";

const primaryButtonClass =
  "inline-flex items-center justify-center rounded-xl bg-[#485443] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#364132] disabled:cursor-not-allowed disabled:opacity-50";

const secondaryButtonClass =
  "inline-flex items-center justify-center rounded-xl border border-[#deded3] bg-white px-4 py-2.5 text-sm font-medium text-[#485443] transition hover:bg-[#f4f3ed]";

export default function InventoryPage() {
  const [items, setItems] = useState<InventoryItem[]>([]);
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

  // Load and validate saved inventory without overwriting malformed data.
  useEffect(() => {
    let cancelled = false;

    Promise.resolve().then(() => {
      if (cancelled) {
        return;
      }

      try {
        const saved = window.localStorage.getItem(STORAGE_KEY);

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
  }, []);

  // Save changes only after a successful initial load.
  useEffect(() => {
    if (!loaded || storageError) {
      return;
    }

    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify(items)
      );
 } catch (error) {
  console.error("Could not save Opossum inventory:", error);

  Promise.resolve().then(() => {
    setStorageError(
      "Inventory changes could not be saved. Check browser storage availability."
    );
  });
}
  }, [items, loaded, storageError]);

  const filteredItems = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();

    return items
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

  const inventoryValue = items.reduce(
    (total, item) => total + item.quantity * item.unitCost,
    0
  );

  const lowStockCount = items.filter(
    (item) => getStockStatus(item) === "low"
  ).length;

  const outOfStockCount = items.filter(
    (item) => getStockStatus(item) === "out"
  ).length;

  function openNewItemForm() {
    setEditingId(null);
    setDraft(createEmptyDraft());
    setFormError(null);
    setShowForm(true);
  }

  function openEditForm(item: InventoryItem) {
    setEditingId(item.id);

    setDraft({
      name: item.name,
      sku: item.sku,
      category: item.category,
      quantity: String(item.quantity),
      unit: item.unit,
      unitCost: String(item.unitCost),
      reorderLevel: String(item.reorderLevel),
      supplier: item.supplier,
      location: item.location,
      notes: item.notes,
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

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (storageError) {
      return;
    }

    const name = draft.name.trim();

    if (!name) {
      setFormError("Enter an item name.");
      return;
    }

    const quantity = Number(draft.quantity);
    const unitCost = Number(draft.unitCost);
    const reorderLevel = Number(draft.reorderLevel);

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

    const now = new Date().toISOString();

    if (editingId) {
      setItems((current) =>
        current.map((item) =>
          item.id === editingId
            ? {
                ...item,
                name,
                sku: draft.sku.trim(),
                category: draft.category,
                quantity,
                unit: draft.unit,
                unitCost,
                reorderLevel,
                supplier: draft.supplier.trim(),
                location: draft.location.trim(),
                notes: draft.notes.trim(),
                updatedAt: now,
              }
            : item
        )
      );
    } else {
      const newItem: InventoryItem = {
        id: crypto.randomUUID(),
        name,
        sku: draft.sku.trim(),
        category: draft.category,
        quantity,
        unit: draft.unit,
        unitCost,
        reorderLevel,
        supplier: draft.supplier.trim(),
        location: draft.location.trim(),
        notes: draft.notes.trim(),
        createdAt: now,
        updatedAt: now,
      };

      setItems((current) => [newItem, ...current]);
    }

    closeForm();
  }

function deleteItem(item: InventoryItem) {
  // Protect historical stock movements from being orphaned.
  try {
    const savedMovementData = window.localStorage.getItem(
      MOVEMENTS_STORAGE_KEY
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

  return (
    <OpossumWorkspace
      title="Inventory"
      description="Track materials, slabs, hardware, shop supplies, and finished products. Monitor stock levels, suppliers, storage locations, and inventory value."
      code="INV"
      status="In development"
    >
      <div className="space-y-8">
        {storageError && (
          <div
            role="alert"
            className="rounded-2xl border border-red-200 bg-red-50 p-4 text-sm leading-6 text-red-800"
          >
            <p className="font-semibold">Inventory storage needs attention</p>
            <p className="mt-1">{storageError}</p>
          </div>
        )}

        {/* Summary cards */}
        <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <SummaryCard
            label="Inventory items"
            value={String(items.length)}
            detail="Unique recorded items"
          />

          <SummaryCard
            label="Inventory value"
            value={formatCurrency(inventoryValue)}
            detail="Quantity × unit cost"
          />

          <SummaryCard
            label="Low stock"
            value={String(lowStockCount)}
            detail="At or below reorder level"
          />

          <SummaryCard
            label="Out of stock"
            value={String(outOfStockCount)}
            detail="Quantity is zero"
          />
        </section>

        {/* Inventory toolbar */}
        <section className="rounded-2xl border border-[#deded3] bg-white/80 p-5">
          <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
            <div>
              <h2 className="text-lg font-semibold text-[#292c27]">
                Inventory records
              </h2>
              <p className="mt-1 text-sm text-[#777b70]">
                {loaded
                  ? `${filteredItems.length} of ${items.length} items`
                  : "Loading inventory…"}
              </p>
            </div>

            <button
              type="button"
              onClick={openNewItemForm}
              disabled={!loaded || Boolean(storageError)}
              className={primaryButtonClass}
            >
              + Add inventory item
            </button>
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

        {/* Add/edit form */}
        {showForm && (
          <section className="rounded-2xl border border-[#cdd3c4] bg-[#f9faf6] p-5 md:p-7">
            <div className="mb-6">
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#858779]">
                {editingId ? "Update record" : "New record"}
              </p>

              <h2 className="mt-2 text-xl font-semibold text-[#292c27]">
                {editingId ? "Edit inventory item" : "Add inventory item"}
              </h2>

              <p className="mt-2 text-sm leading-6 text-[#696d62]">
                Record the item, current quantity, unit cost, and where it
                belongs in your shop.
              </p>
            </div>

            <form onSubmit={handleSubmit} className="space-y-6">
              <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
                <div>
                  <label htmlFor="item-name" className={labelClass}>
                    Item name *
                  </label>

                  <input
                    id="item-name"
                    required
                    autoFocus
                    value={draft.name}
                    onChange={(event) =>
                      setDraft({ ...draft, name: event.target.value })
                    }
                    placeholder="e.g. Cedar elm slab"
                    className={fieldClass}
                  />
                </div>

                <div>
                  <label htmlFor="item-sku" className={labelClass}>
                    SKU / Item code
                  </label>

                  <input
                    id="item-sku"
                    value={draft.sku}
                    onChange={(event) =>
                      setDraft({ ...draft, sku: event.target.value })
                    }
                    placeholder="e.g. LUM-001"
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

                <div>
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
                </div>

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
                </div>

                <div>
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

                  <p className="mt-1.5 text-xs text-[#858779]">
                    Receive a low-stock warning at or below this quantity.
                  </p>
                </div>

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

                <div>
                  <label htmlFor="item-location" className={labelClass}>
                    Storage location
                  </label>

                  <input
                    id="item-location"
                    value={draft.location}
                    onChange={(event) =>
                      setDraft({ ...draft, location: event.target.value })
                    }
                    placeholder="e.g. Lumber rack A"
                    className={fieldClass}
                  />
                </div>
              </div>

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
                  placeholder="Species, dimensions, finish, purchase details, or other notes…"
                  className={fieldClass}
                />
              </div>

              {formError && (
                <p role="alert" className="text-sm text-red-700">
                  {formError}
                </p>
              )}

              <div className="flex flex-wrap gap-3 border-t border-[#deded3] pt-5">
                <button type="submit" className={primaryButtonClass}>
                  {editingId ? "Save changes" : "Add item"}
                </button>

                <button
                  type="button"
                  onClick={closeForm}
                  className={secondaryButtonClass}
                >
                  Cancel
                </button>
              </div>
            </form>
          </section>
        )}

        {/* Inventory list */}
        <section className="overflow-hidden rounded-2xl border border-[#deded3] bg-white/80">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#deded3] px-5 py-4">
            <div>
              <h2 className="font-semibold text-[#292c27]">
                Current inventory
              </h2>

              <p className="mt-1 text-xs text-[#858779]">
                Estimated value is calculated from quantity and recorded unit
                cost.
              </p>
            </div>
          </div>

          {!loaded ? (
            <div className="px-5 py-12 text-center text-sm text-[#777b70]">
              Loading inventory…
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="px-5 py-14 text-center">
              <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-[#eef0e8] text-2xl text-[#647251]">
                +
              </div>

              <h3 className="mt-4 text-lg font-semibold text-[#292c27]">
                {items.length === 0
                  ? "Your inventory starts here"
                  : "No matching items"}
              </h3>

              <p className="mx-auto mt-2 max-w-md text-sm leading-6 text-[#696d62]">
                {items.length === 0
                  ? "Add your first material, supply, or finished product to start tracking what you have in the shop."
                  : "Try changing the search term or filters to find the items you are looking for."}
              </p>

              {items.length === 0 && !storageError && (
                <button
                  type="button"
                  onClick={openNewItemForm}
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
                  <tr className="bg-[#f4f3ed] text-xs uppercase tracking-wide text-[#696d62]">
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

                <tbody className="divide-y divide-[#edede5]">
                  {filteredItems.map((item) => {
                    const status = getStockStatus(item);

                    return (
                      <tr
                        key={item.id}
                        className="align-top transition hover:bg-[#fafaf7]"
                      >
                        <td className="px-5 py-4">
                          <p className="font-medium text-[#292c27]">
                            {item.name}
                          </p>

                          {item.sku && (
                            <p className="mt-1 text-xs text-[#858779]">
                              SKU: {item.sku}
                            </p>
                          )}
                        </td>

                        <td className="px-5 py-4 text-sm text-[#696d62]">
                          {item.category}
                        </td>

                        <td className="px-5 py-4">
                          <span className="font-medium text-[#292c27]">
                            {item.quantity.toLocaleString("en-US", {
                              maximumFractionDigits: 4,
                            })}
                          </span>

                          <span className="ml-1.5 text-xs text-[#777b70]">
                            {item.unit}
                          </span>
                        </td>

                        <td className="px-5 py-4">
                          <span
                            className={`inline-flex rounded-full px-2.5 py-1 text-xs font-medium ${
                              status === "out"
                                ? "bg-red-50 text-red-700"
                                : status === "low"
                                  ? "bg-amber-50 text-amber-800"
                                  : "bg-[#edf1e8] text-[#536747]"
                            }`}
                          >
                            {getStockLabel(item)}
                          </span>
                        </td>

                        <td className="px-5 py-4 text-sm text-[#696d62]">
                          {formatCurrency(item.unitCost)}
                        </td>

                        <td className="px-5 py-4 text-sm font-medium text-[#292c27]">
                          {formatCurrency(item.quantity * item.unitCost)}
                        </td>

                        <td className="px-5 py-4 text-sm">
                          {item.supplier && (
                            <p className="text-[#4f554a]">{item.supplier}</p>
                          )}

                          {item.location && (
                            <p className="mt-1 text-xs text-[#858779]">
                              {item.location}
                            </p>
                          )}

                          {!item.supplier && !item.location && (
                            <span className="text-[#a0a294]">—</span>
                          )}
                        </td>

                        <td className="px-5 py-4">
                          <div className="flex justify-end gap-2">
                            <button
                              type="button"
                              onClick={() => openEditForm(item)}
                              disabled={Boolean(storageError)}
                              className="rounded-lg border border-[#deded3] px-3 py-1.5 text-xs font-medium text-[#485443] transition hover:bg-[#f4f3ed] disabled:opacity-50"
                              aria-label={`Edit ${item.name}`}
                            >
                              Edit
                            </button>

                            <button
                              type="button"
                              onClick={() => deleteItem(item)}
                              disabled={Boolean(storageError)}
                              className="rounded-lg border border-red-200 px-3 py-1.5 text-xs font-medium text-red-700 transition hover:bg-red-50 disabled:opacity-50"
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

          {loaded && items.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#deded3] px-5 py-3 text-xs text-[#858779]">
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
        <InventoryStockMovements
  items={items.map((item) => ({
    id: item.id,
    name: item.name,
    quantity: item.quantity,
    unit: item.unit,
  }))}
  disabled={Boolean(storageError)}
  onAdjustStock={(itemId, newQuantity) => {
    setItems((current) =>
      current.map((item) =>
        item.id === itemId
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

        <p className="text-xs leading-5 text-[#858779]">
          Inventory value is an estimate based on the costs you enter. This
          version does not yet track purchase orders, stock movements, or
          accounting adjustments.
        </p>
      </div>
    </OpossumWorkspace>
  );
}

function SummaryCard({
  label,
  value,
  detail,
}: {
  label: string;
  value: string;
  detail: string;
}) {
  return (
    <div className="rounded-2xl border border-[#deded3] bg-white/80 p-5">
      <p className="text-sm font-medium text-[#696d62]">{label}</p>

      <p className="mt-3 break-words text-2xl font-semibold tracking-tight text-[#292c27]">
        {value}
      </p>

      <p className="mt-2 text-xs text-[#858779]">{detail}</p>
    </div>
  );
}