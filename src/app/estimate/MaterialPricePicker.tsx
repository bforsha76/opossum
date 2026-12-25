"use client";

import { useEffect, useState } from "react";

import { priceDifference } from "@/lib/inventory/materialSelection";
import { ActionButton } from "@/components/ui/OpossumUI";
import type { SupplierMaterialPrice } from "@/lib/suppliers/priceBook";

function bestQuote(rows:SupplierMaterialPrice[]){
  return rows.filter(row=>row.status==="current"&&Number(row.price)>0)
    .sort((a,b)=>Number(a.price)-Number(b.price))[0];
}

export default function MaterialPricePicker({ workspaceId, material, disabled, onAdd, fillPrice = false, priceBasis="catalog" }: {
  priceBasis?: "catalog"|"inventory";
  workspaceId: string;
  material: { sku: string; unit: string; unitCost: number } | null;
  disabled: boolean;
  onAdd: (price?: string, supplier?: string) => void;
  fillPrice?: boolean;
}) {
  const sku = material?.sku.trim() ?? "";
  const unit = material?.unit.trim() ?? "";
  const [prices, setPrices] = useState<SupplierMaterialPrice[]>([]);
  const [selected, setSelected] = useState("");
  const [loading, setLoading] = useState(Boolean(sku && unit));
  const [problem, setProblem] = useState("");

  useEffect(() => {
    if (!sku || !unit) return;
    const controller = new AbortController();
    const query = new URLSearchParams({ workspaceId, sku, unit });
    void fetch("/api/suppliers/prices?" + query, { signal: controller.signal, cache: "no-store" })
      .then(async response => {
        if (!response.ok) throw new Error("Vendor prices could not be checked.");
        const data: { prices: SupplierMaterialPrice[] } = await response.json();
        if (controller.signal.aborted) return;
        setPrices(data.prices);
        setSelected(bestQuote(data.prices)?.id ?? "");
        setLoading(false);
      })
      .catch(() => {
        if (controller.signal.aborted) return;
        setProblem("Vendor prices could not be checked.");
        setLoading(false);
      });
    return () => controller.abort();
  }, [workspaceId, sku, unit]);

  const selectedPrice = prices.find(price => price.id === selected);
  const best=bestQuote(prices);
  return (
    <div className="min-w-0 max-w-full space-y-2" style={fillPrice?undefined:{flex:"1 1 100%",order:-1}}>
      {!!prices.length && <label className="block text-xs text-[#A7C4DC]">Unit price source
        <select value={selected} disabled={disabled} onChange={event => setSelected(event.target.value)}
          className="mt-1 block min-w-0 max-w-full w-full rounded-lg border border-[#315574] bg-[#08182B] p-2 text-sm text-[#E8F2FF]">
          <option value="">{fillPrice ? "Enter price manually" : `Saved material price · $${material?.unitCost.toFixed(2)} / ${unit}`}</option>
          {prices.map(price => <option key={price.id} value={price.id}>
            {price.supplier} · ${price.price} / {price.unit} · {price.effectiveOn}{price.status === "stale" ? " · Stale" : ""}
          </option>)}
        </select>
      </label>}
      {fillPrice&&best&&<p className="text-xs text-[#80E5BF]">Lowest current quote · {best.supplier} · ${best.price} / {best.unit}</p>}
      {!fillPrice&&material&&selectedPrice&&<p role="status" className="text-sm text-[#D1E4F6]">
        {selected===best?.id&&<strong className="text-[#80E5BF]">Lowest current quote · </strong>}
        {priceDifference(material.unitCost,selectedPrice.price,unit,priceBasis)}
      </p>}
      {best&&selected!==best.id&&<p className="text-xs text-amber-200">Manual override. Purchasing checks current quotes again when drafting orders.</p>}
      {!best&&!loading&&prices.length>0&&<p role="status" className="text-xs text-amber-200">No current positive supplier quote. {fillPrice?"Enter a price manually.":"Check the saved material price before adding."}</p>}
      {!fillPrice&&!loading&&!problem&&prices.length>0&&<details aria-label="Supplier comparison" className="rounded-lg border border-[#355573] bg-[#0A1C2F] p-3 text-sm">
        <summary className="cursor-pointer font-semibold text-[#DFEFFC]">Compare supplier quotes ({prices.length})</summary>
        {prices.map(p=><div key={p.id} className="mt-2 flex flex-wrap justify-between gap-2 border-t border-[#294664] pt-2">
          <div className="min-w-0 break-words">{p.supplier}<p className="text-xs text-[#A7C4DC]">{p.source} · Effective {p.effectiveOn}{p.validThrough?" · Through "+p.validThrough:""}</p></div>
          <span className={best?.id===p.id?"text-[#80E5BF]":"text-[#C8DCED]"}>{"$"+p.price} / {p.unit}{best?.id===p.id?" · Lowest":p.status!=="current"?" · "+p.status:Number(p.price)<=0?" · Zero price":""}</span>
        </div>)}
        {prices.filter(p=>p.status==="current"&&Number(p.price)>0).length<2&&<p className="mt-2 text-xs text-amber-200">For a comparison, save a current price for each of two different suppliers using this SKU and unit. Refresh catalog and quotes after saving.</p>}
      </details>}
      {selectedPrice?.status === "stale" && <p role="status" className="text-xs text-amber-200">This supplier price is stale. Verify it before using it.</p>}
      {loading && <p role="status" className="text-xs text-[#A7C4DC]">Checking vendor prices…</p>}
      {!loading && material && sku && !prices.length && !problem && <p className="text-xs text-[#A7C4DC]">{fillPrice ? "No vendor price matches this SKU and unit." : "No vendor price matches this SKU and unit. Using the saved material price."}</p>}
      {problem && <p role="status" className="text-xs text-amber-200">{problem}</p>}
      {(!fillPrice || prices.length > 0) &&
        <ActionButton type="button" variant="secondary" disabled={disabled || !material || loading || (fillPrice && !selectedPrice)}
          onClick={() => onAdd(selectedPrice?.price, selectedPrice?.supplier)}>{fillPrice ? "Use vendor price" : "Add Material"}</ActionButton>}
    </div>
  );
}

// OPOSSUM lowest current quote v1

// Estimate supplier comparison v1
