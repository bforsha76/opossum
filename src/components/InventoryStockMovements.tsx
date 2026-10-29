"use client";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";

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

  // Purchase details for stock receipts.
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

const inputClass =
  "mt-1 w-full rounded-xl border border-[#deded3] bg-white px-3 py-2.5 text-sm text-[#292c27] outline-none focus:border-[#858f72] focus:ring-2 focus:ring-[#858f72]/15";

const labelClass = "text-sm font-medium text-[#4f554a]";

const primaryButtonClass =
  "inline-flex items-center justify-center rounded-xl bg-[#485443] px-4 py-2.5 text-sm font-semibold text-white transition hover:bg-[#364132] disabled:cursor-not-allowed disabled:opacity-50";

const secondaryButtonClass =
  "inline-flex items-center justify-center rounded-xl border border-[#deded3] bg-white px-4 py-2.5 text-sm font-medium text-[#485443] transition hover:bg-[#f4f3ed]";

function isMovementKind(value: unknown): value is MovementKind {
  return (
    value === "Received" ||
    value === "Consumed" ||
    value === "Adjustment"
  );
}

function isStockMovement(value: unknown): value is StockMovement {
  if (typeof value !== "object" || value === null) {
    return false;
  }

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

  return Number.isNaN(date.getTime())
    ? value
    : date.toLocaleString();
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

  // Load the saved movement history without overwriting invalid data.
  useEffect(() => {
    let cancelled = false;

    Promise.resolve().then(() => {
      if (cancelled) {
        return;
      }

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

  // Persist changes only after the saved history has loaded successfully.
  useEffect(() => {
    if (!loaded || storageError) {
      return;
    }

    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify(movements)
      );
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
    setDraft({
      ...createEmptyDraft(),
      itemId: items[0]?.id ?? "",
    });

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

    if (disabled || storageError) {
      return;
    }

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
      setFormError(
        "Received and consumed quantities must be greater than zero."
      );
      return;
    }

    const reason = draft.reason.trim();
    const supplier =
  draft.kind === "Received" ? draft.supplier.trim() : "";

const purchaseReference =
  draft.kind === "Received"
    ? draft.purchaseReference.trim()
    : "";

let purchaseUnitCost: number | undefined;
let purchaseTotalCost: number | undefined;

if (
  draft.kind === "Received" &&
  draft.purchaseUnitCost.trim() !== ""
) {
  const parsedPurchaseUnitCost = Number(draft.purchaseUnitCost);

  if (
    !Number.isFinite(parsedPurchaseUnitCost) ||
    parsedPurchaseUnitCost < 0
  ) {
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

    if (!reason) {
      setFormError("Enter a reason for the stock movement.");
      return;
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
      // An adjustment records the newly counted quantity.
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
  ? {
      supplier,
      purchaseUnitCost,
      purchaseTotalCost,
      purchaseReference,
    }
  : {}),
    };

    onAdjustStock(item.id, quantityAfter);
    setMovements((current) => [movement, ...current]);

    closeForm();
  }

  const recentMovements = movements.slice(0, 25);

  return (
    <section className="overflow-hidden rounded-2xl border border-[#deded3] bg-white/80">
      <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[#deded3] p-5">
        <div>
          <h2 className="text-lg font-semibold text-[#292c27]">
            Stock movements
          </h2>

          <p className="mt-1 text-sm leading-6 text-[#696d62]">
            Record material receipts, consumption, and physical stock
            corrections with a reason and quantity history.
          </p>
        </div>

        <button
          type="button"
          onClick={openForm}
          disabled={
            disabled ||
            !loaded ||
            items.length === 0 ||
            Boolean(storageError)
          }
          className={primaryButtonClass}
        >
          + Record movement
        </button>
      </div>

      {storageError && (
        <div
          role="alert"
          className="m-5 rounded-xl border border-red-200 bg-red-50 p-4 text-sm leading-6 text-red-800"
        >
          {storageError}
        </div>
      )}

      {showForm && (
        <form
          onSubmit={handleSubmit}
          className="space-y-5 border-b border-[#deded3] bg-[#f9faf6] p-5"
        >
          <div>
            <h3 className="font-semibold text-[#292c27]">
              Record a stock movement
            </h3>

            <p className="mt-1 text-sm text-[#696d62]">
              Each movement records the quantity before and after the change.
            </p>
          </div>

          <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-4">
            <div>
              <label htmlFor="movement-item" className={labelClass}>
                Inventory item
              </label>

              <select
                id="movement-item"
                required
                value={draft.itemId}
                onChange={(event) =>
                  setDraft({ ...draft, itemId: event.target.value })
                }
                className={inputClass}
              >
                <option value="">Select an item</option>

                {items.map((item) => (
                  <option key={item.id} value={item.id}>
                    {item.name} — {item.quantity} {item.unit}
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label htmlFor="movement-kind" className={labelClass}>
                Movement type
              </label>

              <select
                id="movement-kind"
                value={draft.kind}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    kind: event.target.value as MovementKind,
                  })
                }
                className={inputClass}
              >
                <option value="Received">Stock received</option>
                <option value="Consumed">Material consumed</option>
                <option value="Adjustment">Physical count adjustment</option>
              </select>
            </div>

            <div>
              <label htmlFor="movement-quantity" className={labelClass}>
                {draft.kind === "Adjustment"
                  ? "New counted quantity"
                  : "Quantity"}
              </label>

              <input
                id="movement-quantity"
                type="number"
                min="0"
                step="any"
                required
                value={draft.quantity}
                onChange={(event) =>
                  setDraft({ ...draft, quantity: event.target.value })
                }
                className={inputClass}
              />

              <p className="mt-1 text-xs text-[#858779]">
                {draft.kind === "Adjustment"
                  ? "Enter the actual quantity on hand."
                  : "Enter the amount received or consumed."}
              </p>
            </div>

            <div>
              <label htmlFor="movement-reason" className={labelClass}>
                Reason
              </label>

              <input
                id="movement-reason"
                required
                value={draft.reason}
                onChange={(event) =>
                  setDraft({ ...draft, reason: event.target.value })
                }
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
      <label htmlFor="movement-supplier" className={labelClass}>
        Supplier
      </label>

      <input
        id="movement-supplier"
        value={draft.supplier}
        onChange={(event) =>
          setDraft({ ...draft, supplier: event.target.value })
        }
        placeholder="e.g. Local lumber supplier"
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
        onChange={(event) =>
          setDraft({
            ...draft,
            purchaseUnitCost: event.target.value,
          })
        }
        placeholder="0.00"
        className={inputClass}
      />

      <p className="mt-1 text-xs text-[#858779]">
        Total purchase cost is calculated automatically.
      </p>
    </div>

    <div>
      <label htmlFor="movement-reference" className={labelClass}>
        Invoice / Reference
      </label>

      <input
        id="movement-reference"
        value={draft.purchaseReference}
        onChange={(event) =>
          setDraft({
            ...draft,
            purchaseReference: event.target.value,
          })
        }
        placeholder="e.g. INV-1042"
        className={inputClass}
      />
    </div>
  </>
)}
          </div>

          {formError && (
            <p role="alert" className="text-sm text-red-700">
              {formError}
            </p>
          )}

          <div className="flex flex-wrap gap-3">
            <button type="submit" className={primaryButtonClass}>
              Save movement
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
      )}

      {!loaded ? (
        <p className="p-5 text-sm text-[#777b70]">
          Loading stock history…
        </p>
      ) : recentMovements.length === 0 ? (
        <div className="p-8 text-center">
          <h3 className="font-medium text-[#292c27]">
            No stock movements recorded
          </h3>

          <p className="mt-2 text-sm leading-6 text-[#696d62]">
            Transactions will appear here when you receive stock, consume
            material, or correct a physical count.
          </p>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[960px] border-collapse text-left"></table><table className="w-full min-w-[760px] border-collapse text-left">
            <thead>
              <tr className="bg-[#f4f3ed] text-xs uppercase tracking-wide text-[#696d62]">
                <th className="px-5 py-3 font-semibold">Date</th>
                <th className="px-5 py-3 font-semibold">Item</th>
                <th className="px-5 py-3 font-semibold">Movement</th>
                <th className="px-5 py-3 font-semibold">Change</th>
                <th className="px-5 py-3 font-semibold">Stock after</th>
                <th className="px-5 py-3 font-semibold">Reason</th>
                <th className="px-5 py-3 font-semibold">Purchase details</th>
              </tr>
            </thead>

            <tbody className="divide-y divide-[#edede5]">
              {recentMovements.map((movement) => (
                <tr
                  key={movement.id}
                  className="align-top hover:bg-[#fafaf7]"
                >
                  <td className="whitespace-nowrap px-5 py-4 text-xs text-[#696d62]">
                    {formatDate(movement.createdAt)}
                  </td>

                  <td className="px-5 py-4 text-sm font-medium text-[#292c27]">
                    {movement.itemName}
                  </td>

                  <td className="px-5 py-4 text-sm text-[#696d62]">
                    {movement.kind}
                  </td>

                  <td className="whitespace-nowrap px-5 py-4 text-sm font-medium text-[#292c27]">
                    {movement.quantityChange > 0 ? "+" : ""}
                    {movement.quantityChange.toLocaleString("en-US", {
                      maximumFractionDigits: 4,
                    })}{" "}
                    {movement.unit}
                  </td>

                  <td className="whitespace-nowrap px-5 py-4 text-sm text-[#292c27]">
                    {movement.quantityAfter.toLocaleString("en-US", {
                      maximumFractionDigits: 4,
                    })}{" "}
                    {movement.unit}
                  </td>

                  <td className="max-w-xs px-5 py-4 text-sm text-[#696d62]">
  {movement.reason}
</td>

<td className="px-5 py-4 text-sm text-[#696d62]">
  {movement.supplier && (
    <p>Supplier: {movement.supplier}</p>
  )}

  {typeof movement.purchaseUnitCost === "number" && (
    <p className="mt-1">
      Unit cost: {formatCurrency(movement.purchaseUnitCost)}
    </p>
  )}

  {typeof movement.purchaseTotalCost === "number" && (
    <p className="mt-1 font-medium text-[#292c27]">
      Total: {formatCurrency(movement.purchaseTotalCost)}
    </p>
  )}

  {movement.purchaseReference && (
    <p className="mt-1 text-xs">
      Reference: {movement.purchaseReference}
    </p>
  )}

  {!movement.supplier &&
    typeof movement.purchaseUnitCost !== "number" &&
    typeof movement.purchaseTotalCost !== "number" &&
    !movement.purchaseReference && <span>—</span>}
</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {movements.length > 25 && (
        <p className="border-t border-[#deded3] px-5 py-3 text-xs text-[#858779]">
          Showing the 25 most recent of {movements.length} movements.
        </p>
      )}
    </section>
  );
}