"use client";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";

// Kept unchanged until Inventory migrates to PostgreSQL.
const STORAGE_KEY = "opossum-inventory-movements-v1";

type MovementKind = "Received" | "Consumed" | "Adjustment";

type InventoryItemOption = {
  id: string;
  name: string;
  quantity: number;
  unit: string;
};

type StockMovement = {
  id: string;
  itemId: string;
  itemName: string;
  kind: MovementKind;
  quantityChange: number;
  quantityBefore: number;
  quantityAfter: number;
  unit: string;
  reason: string;
  createdAt: string;
  supplier?: string;
  purchaseUnitCost?: number;
  purchaseTotalCost?: number;
  purchaseReference?: string;
};

type MovementDraft = {
  itemId: string;
  kind: MovementKind;
  quantity: string;
  reason: string;
  supplier: string;
  purchaseUnitCost: string;
  purchaseReference: string;
};

type InventoryStockMovementsProps = {
  items: InventoryItemOption[];
  disabled?: boolean;
  onAdjustStock: (itemId: string, newQuantity: number) => void;
};

// Match the Projects dashboard surfaces, using Inventory's copper-orange accent.
const inputClass =
  "mt-1 w-full rounded-xl border border-[#355979] bg-[#0A1C30] px-3 py-2.5 text-sm text-[#E8F2FF] outline-none transition placeholder:text-[#7894AF] focus:border-[#D88748] focus:ring-2 focus:ring-[#D88748]/20 disabled:cursor-not-allowed disabled:opacity-50";

const labelClass = "text-sm font-medium text-[#BBD0E3]";

const primaryButtonClass =
  "inline-flex items-center justify-center rounded-xl bg-[#F2B86B] px-4 py-2.5 text-sm font-bold text-[#071525] transition hover:bg-[#FFD09A] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#F2B86B] disabled:cursor-not-allowed disabled:opacity-50";

const secondaryButtonClass =
  "inline-flex items-center justify-center rounded-xl border border-[#355979] bg-[#10263E] px-4 py-2.5 text-sm font-medium text-[#C7DCED] transition hover:bg-[#1B3957] hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#D88748]";

function isMovementKind(value: unknown): value is MovementKind {
  return value === "Received" || value === "Consumed" || value === "Adjustment";
}

function isStockMovement(value: unknown): value is StockMovement {
  if (typeof value !== "object" || value === null) return false;

  const movement = value as Record<string, unknown>;
  return (
    typeof movement.id === "string" &&
    typeof movement.itemId === "string" &&
    typeof movement.itemName === "string" &&
    isMovementKind(movement.kind) &&
    typeof movement.quantityChange === "number" &&
    Number.isFinite(movement.quantityChange) &&
    typeof movement.quantityBefore === "number" &&
    Number.isFinite(movement.quantityBefore) &&
    movement.quantityBefore >= 0 &&
    typeof movement.quantityAfter === "number" &&
    Number.isFinite(movement.quantityAfter) &&
    movement.quantityAfter >= 0 &&
    typeof movement.unit === "string" &&
    typeof movement.reason === "string" &&
    (typeof movement.supplier === "undefined" ||
      typeof movement.supplier === "string") &&
    (typeof movement.purchaseUnitCost === "undefined" ||
      (typeof movement.purchaseUnitCost === "number" &&
        Number.isFinite(movement.purchaseUnitCost) &&
        movement.purchaseUnitCost >= 0)) &&
    (typeof movement.purchaseTotalCost === "undefined" ||
      (typeof movement.purchaseTotalCost === "number" &&
        Number.isFinite(movement.purchaseTotalCost) &&
        movement.purchaseTotalCost >= 0)) &&
    (typeof movement.purchaseReference === "undefined" ||
      typeof movement.purchaseReference === "string") &&
    typeof movement.createdAt === "string"
  );
}

function createEmptyDraft(): MovementDraft {
  return {
    itemId: "",
    kind: "Received",
    quantity: "",
    reason: "",
    supplier: "",
    purchaseUnitCost: "",
    purchaseReference: "",
  };
}

function formatCurrency(value: number): string {
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
  }).format(value);
}

function formatDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleString();
}

function formatQuantity(value: number): string {
  return value.toLocaleString("en-US", { maximumFractionDigits: 4 });
}

function movementBadge(kind: MovementKind): string {
  switch (kind) {
    case "Received":
      return "border-[#285D52] bg-[#123E39] text-[#8CE5BB]";
    case "Consumed":
      return "border-[#71502D] bg-[#432F15] text-[#FFD69C]";
    case "Adjustment":
      return "border-[#345E83] bg-[#183553] text-[#9FC9EC]";
  }
}

export default function InventoryStockMovements({
  items,
  disabled = false,
  onAdjustStock,
}: InventoryStockMovementsProps) {
  const [movements, setMovements] = useState<StockMovement[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [storageError, setStorageError] = useState<string | null>(null);
  const [showForm, setShowForm] = useState(false);
  const [draft, setDraft] = useState<MovementDraft>(createEmptyDraft);
  const [formError, setFormError] = useState<string | null>(null);

  // Validate stored history before displaying or writing it.
  useEffect(() => {
    let cancelled = false;

    Promise.resolve().then(() => {
      if (cancelled) return;

      try {
        const saved = window.localStorage.getItem(STORAGE_KEY);
        if (saved === null) {
          setMovements([]);
          setLoaded(true);
          return;
        }

        const parsed: unknown = JSON.parse(saved);
        if (!Array.isArray(parsed) || !parsed.every(isStockMovement)) {
          throw new Error("Saved stock movement data is invalid.");
        }

        setMovements(parsed);
        setLoaded(true);
      } catch (error) {
        console.error("Could not load stock movements:", error);
        setStorageError(
          "The stock movement history could not be loaded safely. Saved data has not been overwritten."
        );
        setLoaded(true);
      }
    });

    return () => {
      cancelled = true;
    };
  }, []);

  // Do not overwrite malformed browser data or write before initial load.
  useEffect(() => {
    if (!loaded || storageError) return;

    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(movements));
    } catch (error) {
      console.error("Could not save stock movements:", error);
      Promise.resolve().then(() => {
        setStorageError(
          "The movement history could not be saved. Check browser storage availability."
        );
      });
    }
  }, [movements, loaded, storageError]);

  function openForm() {
    setDraft({ ...createEmptyDraft(), itemId: items[0]?.id ?? "" });
    setFormError(null);
    setShowForm(true);
  }

  function closeForm() {
    setShowForm(false);
    setDraft(createEmptyDraft());
    setFormError(null);
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (disabled || !loaded || storageError) return;

    const item = items.find((candidate) => candidate.id === draft.itemId);
    if (!item) {
      setFormError("Select an inventory item.");
      return;
    }

    if (draft.quantity.trim() === "") {
      setFormError("Enter a quantity.");
      return;
    }

    const amount = Number(draft.quantity);
    if (!Number.isFinite(amount) || amount < 0) {
      setFormError("Enter a valid, non-negative quantity.");
      return;
    }

    if (draft.kind !== "Adjustment" && amount === 0) {
      setFormError("Received and consumed quantities must be greater than zero.");
      return;
    }

    const reason = draft.reason.trim();
    if (!reason) {
      setFormError("Enter a reason for the stock movement.");
      return;
    }

    const supplier = draft.kind === "Received" ? draft.supplier.trim() : "";
    const purchaseReference =
      draft.kind === "Received" ? draft.purchaseReference.trim() : "";

    let purchaseUnitCost: number | undefined;
    let purchaseTotalCost: number | undefined;

    if (draft.kind === "Received" && draft.purchaseUnitCost.trim() !== "") {
      const parsedPurchaseUnitCost = Number(draft.purchaseUnitCost);
      if (!Number.isFinite(parsedPurchaseUnitCost) || parsedPurchaseUnitCost < 0) {
        setFormError("Purchase cost must be a valid non-negative amount.");
        return;
      }

      const calculatedTotal = amount * parsedPurchaseUnitCost;
      if (!Number.isFinite(calculatedTotal)) {
        setFormError("The total purchase cost is outside the supported range.");
        return;
      }

      purchaseUnitCost = parsedPurchaseUnitCost;
      purchaseTotalCost = calculatedTotal;
    }

    const quantityBefore = item.quantity;
    let quantityAfter: number;

    if (draft.kind === "Received") {
      quantityAfter = quantityBefore + amount;
    } else if (draft.kind === "Consumed") {
      quantityAfter = quantityBefore - amount;
      if (quantityAfter < 0) {
        setFormError(
          `You cannot consume ${amount} ${item.unit}; only ${quantityBefore} ${item.unit} is available.`
        );
        return;
      }
    } else {
      // Physical count adjustments set the absolute quantity on hand.
      quantityAfter = amount;
    }

    if (!Number.isFinite(quantityAfter)) {
      setFormError("The resulting quantity is outside the supported range.");
      return;
    }

    const movement: StockMovement = {
      id: crypto.randomUUID(),
      itemId: item.id,
      itemName: item.name,
      kind: draft.kind,
      quantityChange: quantityAfter - quantityBefore,
      quantityBefore,
      quantityAfter,
      unit: item.unit,
      reason,
      createdAt: new Date().toISOString(),
      ...(draft.kind === "Received"
        ? { supplier, purchaseUnitCost, purchaseTotalCost, purchaseReference }
        : {}),
    };

    // Preserve the current Inventory page contract and movement ledger behavior.
    onAdjustStock(item.id, quantityAfter);
    setMovements((current) => [movement, ...current]);
    closeForm();
  }

  const recentMovements = movements.slice(0, 25);
  const selectedItem = items.find((item) => item.id === draft.itemId);
  const enteredAmount = draft.quantity.trim() === "" ? NaN : Number(draft.quantity);
  const validPreviewAmount = Number.isFinite(enteredAmount) && enteredAmount >= 0;
  const projectedStock =
    selectedItem && validPreviewAmount
      ? draft.kind === "Received"
        ? selectedItem.quantity + enteredAmount
        : draft.kind === "Consumed"
          ? selectedItem.quantity - enteredAmount
          : enteredAmount
      : null;
  const purchasePreview =
    draft.kind === "Received" &&
    validPreviewAmount &&
    draft.purchaseUnitCost.trim() !== "" &&
    Number.isFinite(Number(draft.purchaseUnitCost)) &&
    Number(draft.purchaseUnitCost) >= 0
      ? enteredAmount * Number(draft.purchaseUnitCost)
      : null;

  return (
    <section
      aria-labelledby="stock-movements-title"
      className="overflow-hidden rounded-2xl border border-[#294B6C] bg-[#0C2036] text-[#E8F2FF]"
    >
      <div className="flex flex-wrap items-start justify-between gap-5 border-b border-[#294B6C] p-5 sm:p-6">
        <div className="max-w-2xl">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-[#D88748]">
            Inventory operations
          </p>
          <h2 id="stock-movements-title" className="mt-2 text-xl font-semibold text-white">
            Stock movements
          </h2>
          <p className="mt-2 text-sm leading-6 text-[#A9C3D9]">
            Record material receipts, consumption, and physical stock corrections.
            Every movement captures the quantity before and after the change.
          </p>
        </div>

        <button
          type="button"
          onClick={openForm}
          disabled={disabled || !loaded || items.length === 0 || Boolean(storageError)}
          className={primaryButtonClass}
        >
          + Record movement
        </button>
      </div>

      <div className="grid gap-3 border-b border-[#294B6C] p-5 sm:grid-cols-3 sm:p-6">
        {([
          { label: "Received", count: movements.filter((m) => m.kind === "Received").length, color: "#8CE5BB" },
          { label: "Consumed", count: movements.filter((m) => m.kind === "Consumed").length, color: "#FFD69C" },
          { label: "Adjustments", count: movements.filter((m) => m.kind === "Adjustment").length, color: "#9FC9EC" },
        ] as const).map((stat) => (
          <div key={stat.label} className="rounded-xl border border-[#294B6C] bg-[#10263E] px-4 py-3">
            <p className="text-xs font-medium text-[#A9C3D9]">{stat.label}</p>
            <p className="mt-1 text-2xl font-semibold" style={{ color: stat.color }}>
              {loaded ? stat.count : "â€”"}
            </p>
          </div>
        ))}
      </div>

      {storageError && (
        <div role="alert" className="m-5 rounded-xl border border-[#8B4450] bg-[#3A1C2B] p-4 text-sm leading-6 text-[#FFC5CB]">
          {storageError}
        </div>
      )}

      {showForm && (
        <form onSubmit={handleSubmit} className="space-y-5 border-b border-[#294B6C] bg-[#0A1C30] p-5 sm:p-6">
          <div>
            <p className="text-xs font-semibold uppercase tracking-[0.16em] text-[#D88748]">
              New transaction
            </p>
            <h3 className="mt-2 text-lg font-semibold text-white">Record a stock movement</h3>
            <p className="mt-1 text-sm text-[#A9C3D9]">
              Select the material, enter the quantity, and document why the stock changed.
            </p>
          </div>

          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            <div>
              <label htmlFor="movement-item" className={labelClass}>Inventory item</label>
              <select
                id="movement-item"
                required
                value={draft.itemId}
                onChange={(event) => setDraft({ ...draft, itemId: event.target.value })}
                className={inputClass}
              >
                <option value="">Select an item</option>
                {items.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} â€” {formatQuantity(item.quantity)} {item.unit}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="movement-kind" className={labelClass}>Movement type</label>
              <select
                id="movement-kind"
                value={draft.kind}
                onChange={(event) => setDraft({ ...draft, kind: event.target.value as MovementKind })}
                className={inputClass}
              >
                <option value="Received">Stock received</option>
                <option value="Consumed">Material consumed</option>
                <option value="Adjustment">Physical count adjustment</option>
              </select>
            </div>

            <div>
              <label htmlFor="movement-quantity" className={labelClass}>
                {draft.kind === "Adjustment" ? "New counted quantity" : "Quantity"}
              </label>
              <input
                id="movement-quantity"
                type="number"
                min="0"
                step="any"
                required
                value={draft.quantity}
                onChange={(event) => setDraft({ ...draft, quantity: event.target.value })}
                className={inputClass}
              />
              <p className="mt-1.5 text-xs text-[#88A7C2]">
                {draft.kind === "Adjustment"
                  ? "Enter the actual stock on hand."
                  : "Enter the amount received or consumed."}
              </p>
            </div>

            <div>
              <label htmlFor="movement-reason" className={labelClass}>Reason</label>
              <input
                id="movement-reason"
                required
                value={draft.reason}
                onChange={(event) => setDraft({ ...draft, reason: event.target.value })}
                placeholder={
                  draft.kind === "Received"
                    ? "e.g. Supplier delivery"
                    : draft.kind === "Consumed"
                      ? "e.g. Project material use"
                      : "e.g. Physical count"
                }
                className={inputClass}
              />
            </div>

            {draft.kind === "Received" && (
              <>
                <div>
                  <label htmlFor="movement-supplier" className={labelClass}>Supplier</label>
                  <input
                    id="movement-supplier"
                    value={draft.supplier}
                    onChange={(event) => setDraft({ ...draft, supplier: event.target.value })}
                    placeholder="Supplier or vendor name"
                    className={inputClass}
                  />
                </div>

                <div>
                  <label htmlFor="movement-unit-cost" className={labelClass}>
                    Purchase cost per unit ($)
                  </label>
                  <input
                    id="movement-unit-cost"
                    type="number"
                    min="0"
                    step="0.01"
                    value={draft.purchaseUnitCost}
                    onChange={(event) => setDraft({ ...draft, purchaseUnitCost: event.target.value })}
                    placeholder="0.00"
                    className={inputClass}
                  />
                  <p className="mt-1.5 text-xs text-[#88A7C2]">
                    Total purchase cost is calculated automatically.
                  </p>
                </div>

                <div>
                  <label htmlFor="movement-reference" className={labelClass}>Invoice / Reference</label>
                  <input
                    id="movement-reference"
                    value={draft.purchaseReference}
                    onChange={(event) => setDraft({ ...draft, purchaseReference: event.target.value })}
                    placeholder="e.g. INV-1042"
                    className={inputClass}
                  />
                </div>
              </>
            )}
          </div>

          {selectedItem && (
            <div className="flex flex-wrap items-center gap-x-8 gap-y-2 rounded-xl border border-[#355979] bg-[#10263E] px-4 py-3 text-sm">
              <span className="text-[#B4CBDF]">
                Current stock: <strong className="font-semibold text-white">{formatQuantity(selectedItem.quantity)} {selectedItem.unit}</strong>
              </span>
              {projectedStock !== null && Number.isFinite(projectedStock) && (
                <span className="text-[#B4CBDF]">
                  Projected stock:{" "}
                  <strong className={projectedStock < 0 ? "font-semibold text-[#FFB4BD]" : "font-semibold text-[#F0A765]"}>
                    {formatQuantity(projectedStock)} {selectedItem.unit}
                  </strong>
                </span>
              )}
              {purchasePreview !== null && Number.isFinite(purchasePreview) && (
                <span className="text-[#B4CBDF]">
                  Purchase total: <strong className="font-semibold text-white">{formatCurrency(purchasePreview)}</strong>
                </span>
              )}
            </div>
          )}

          {formError && (
            <p role="alert" className="rounded-lg border border-[#8B4450] bg-[#3A1C2B] px-4 py-3 text-sm text-[#FFC5CB]">
              {formError}
            </p>
          )}

          <div className="flex flex-wrap gap-3 border-t border-[#294B6C] pt-5">
            <button type="submit" disabled={disabled || Boolean(storageError)} className={primaryButtonClass}>
              Save movement
            </button>
            <button type="button" onClick={closeForm} className={secondaryButtonClass}>
              Cancel
            </button>
          </div>
        </form>
      )}

      {!loaded ? (
        <p className="p-6 text-sm text-[#A9C3D9]">Loading stock historyâ€¦</p>
      ) : recentMovements.length === 0 ? (
        <div className="p-8 text-center sm:p-12">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl border border-[#355979] bg-[#17334B] text-2xl text-[#D88748]">
            â†•
          </div>
          <h3 className="mt-4 text-base font-semibold text-white">No stock movements recorded</h3>
          <p className="mx-auto mt-2 max-w-lg text-sm leading-6 text-[#A9C3D9]">
            {items.length === 0
              ? "Add an inventory item first. Then you can record receipts, material use, and physical stock counts here."
              : "Use Record movement to receive stock, consume materials, or correct a physical count. Your movement history will appear here."}
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[960px] border-collapse text-left">
            <thead>
              <tr className="border-b border-[#294B6C] bg-[#102B45] text-xs uppercase tracking-wide text-[#A9C3D9]">
                <th scope="col" className="px-5 py-3 font-semibold">Date</th>
                <th scope="col" className="px-5 py-3 font-semibold">Item</th>
                <th scope="col" className="px-5 py-3 font-semibold">Movement</th>
                <th scope="col" className="px-5 py-3 font-semibold">Change</th>
                <th scope="col" className="px-5 py-3 font-semibold">Stock after</th>
                <th scope="col" className="px-5 py-3 font-semibold">Reason</th>
                <th scope="col" className="px-5 py-3 font-semibold">Purchase details</th>
              </tr>
            </thead>

            <tbody className="divide-y divide-[#294B6C]">
              {recentMovements.map((movement) => (
                <tr key={movement.id} className="align-top transition hover:bg-[#102B45]">
                  <td className="whitespace-nowrap px-5 py-4 text-xs text-[#A9C3D9]">
                    {formatDate(movement.createdAt)}
                  </td>
                  <td className="px-5 py-4 text-sm font-semibold text-white">
                    {movement.itemName}
                  </td>
                  <td className="px-5 py-4 text-sm">
                    <span className={`inline-flex rounded-full border px-2.5 py-1 text-xs font-semibold ${movementBadge(movement.kind)}`}>
                      {movement.kind}
                    </span>
                  </td>
                  <td className={`whitespace-nowrap px-5 py-4 text-sm font-semibold ${movement.quantityChange > 0 ? "text-[#8CE5BB]" : movement.quantityChange < 0 ? "text-[#FFD69C]" : "text-[#C5D9E9]"}`}>
                    {movement.quantityChange > 0 ? "+" : ""}
                    {formatQuantity(movement.quantityChange)} {movement.unit}
                  </td>
                  <td className="whitespace-nowrap px-5 py-4 text-sm text-[#E8F2FF]">
                    {formatQuantity(movement.quantityAfter)} {movement.unit}
                  </td>
                  <td className="max-w-xs px-5 py-4 text-sm text-[#BBD0E3]">
                    {movement.reason}
                  </td>
                  <td className="px-5 py-4 text-sm text-[#BBD0E3]">
                    {movement.supplier && <p>Supplier: {movement.supplier}</p>}
                    {typeof movement.purchaseUnitCost === "number" && (
                      <p className="mt-1">Unit cost: {formatCurrency(movement.purchaseUnitCost)}</p>
                    )}
                    {typeof movement.purchaseTotalCost === "number" && (
                      <p className="mt-1 font-semibold text-white">Total: {formatCurrency(movement.purchaseTotalCost)}</p>
                    )}
                    {movement.purchaseReference && (
                      <p className="mt-1 text-xs text-[#A9C3D9]">Reference: {movement.purchaseReference}</p>
                    )}
                    {!movement.supplier &&
                      typeof movement.purchaseUnitCost !== "number" &&
                      typeof movement.purchaseTotalCost !== "number" &&
                      !movement.purchaseReference && <span className="text-[#7894AF]">â€”</span>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#294B6C] px-5 py-3 text-xs text-[#88A7C2]">
        <span>
          {movements.length > 25
            ? `Showing the 25 most recent of ${movements.length} movements.`
            : loaded
              ? `${movements.length} movement${movements.length === 1 ? "" : "s"} recorded.`
              : "Loading historyâ€¦"}
        </span>
        <span>History is currently saved in this browser until PostgreSQL integration.</span>
      </div>
    </section>
  );
}
