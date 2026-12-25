"use client";

import {quantityLabel} from "@/lib/inventory/materialSelection";
import { useEffect, useState } from "react";

type Location = { id: string; name: string };
type Stock = {
  itemId: string;
  name: string;
  sku: string;
  reference: string;
  locationId: string;
  location: string;
  unit: string;
  quantity: string;
};

export default function LiveStockByLocation({workspaceId}:{workspaceId:string}) {
  const [locationId, setLocationId] = useState("");
  const [locations, setLocations] = useState<Location[]>([]);
  const [stock, setStock] = useState<Stock[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [problem, setProblem] = useState("");
  const [refreshCount, setRefreshCount] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const query = "?" + new URLSearchParams({workspaceId, ...(locationId?{locationId}:{})});
        const response = await fetch("/api/inventory/stock-by-location" + query, {
          signal: controller.signal, cache: "no-store",
        });
        const result = await response.json();
        if (!response.ok) throw new Error(result.error || "Could not load live inventory.");
        if (!controller.signal.aborted) {
          setLocations(result.locations);
          setStock(result.stock);
          setHasMore(result.hasMore);
        }
      } catch (error) {
        if (!controller.signal.aborted) setProblem(error instanceof Error ? error.message : "Could not load live inventory.");
      }
    }
    void load();
    return () => controller.abort();
  }, [locationId, refreshCount, workspaceId]);

  function resetResults() {
    setStock(null);
    setProblem("");
    setHasMore(false);
  }

  return (
    <section aria-labelledby="live-inventory-stock-heading" className="space-y-4 rounded-2xl border border-[#294B6C] bg-[#0C2036] p-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="live-inventory-stock-heading" className="text-xl font-semibold">Live stock by location</h2>
          <p className="mt-1 text-sm text-[#A9C3D9]">Registered stock locations and on-hand quantities.</p>
        </div>
        <div className="flex flex-wrap items-end gap-2">
          <label className="grid gap-1 text-sm text-[#A9C3D9]">
            Stock location
            <select value={locationId} onChange={event => { resetResults(); setLocationId(event.target.value); }}
              className="max-w-full rounded-lg border border-[#416D91] bg-[#08182B] px-3 py-2 text-[#E8F2FF]">
              <option value="">All locations</option>
              {locations.map(location => <option key={location.id} value={location.id}>{location.name}</option>)}
            </select>
          </label>
          <button type="button" onClick={() => { resetResults(); setRefreshCount(count => count + 1); }}
            className="rounded-lg border border-[#416D91] px-3 py-2 text-sm hover:bg-[#173B5B]">Refresh stock</button>
        </div>
      </div>
      {problem && <p role="alert" className="text-rose-200">{problem}</p>}
      {!stock && !problem && <p role="status" className="text-sm">Loading live stock…</p>}
      {stock?.length === 0 && <p className="text-sm text-[#A9C3D9]">{locations.length ? "No live items at the selected locations." : "No active stock locations are configured."}</p>}
      {!!stock?.length && (
        <div className="overflow-x-auto rounded-lg border border-[#294B6C]">
          <table className="w-full min-w-96 text-left text-sm">
            <thead className="bg-[#142E49] text-[#A9C3D9]">
              <tr>{["Item", "SKU", "Location", "On hand"].map(label => <th key={label} scope="col" className="px-3 py-2">{label}</th>)}</tr>
            </thead>
            <tbody>
              {stock.map(row => (
                <tr key={`${row.itemId}:${row.locationId}`} className="border-t border-[#294B6C]">
                  <th scope="row" className="px-3 py-2 text-left">{row.name} <span className="block text-xs font-normal text-[#A9C3D9]">{row.reference}</span></th>
                  <td className="px-3 py-2">{row.sku || "—"}</td>
                  <td className="px-3 py-2">{row.location}</td>
                  <td className="px-3 py-2 tabular-nums">{quantityLabel(row.quantity,row.unit)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {hasMore && <p className="text-sm text-[#A9C3D9]">Showing the first 500 stock rows. Choose a location to narrow the list.</p>}
    </section>
  );
}
