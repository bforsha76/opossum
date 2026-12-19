"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";

import type { MaterialCloseoutRow } from "@/lib/projects/materialCloseout";

type Data = {
  version: string;
  rows: MaterialCloseoutRow[];
  latest: { version: string; confirmedAt: string; snapshot: { materials: (MaterialCloseoutRow & { scrap: string; used: string })[] } } | null;
};
const endpoint = "/api/projects/material-closeout";
const format = (value: string) => value.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");

export default function MaterialCloseout({ workspaceId, projectId, canConfirm }: {
  workspaceId: string; projectId: string; canConfirm: boolean;
}) {
  return <ProjectMaterials key={workspaceId+":"+projectId} {...{workspaceId,projectId,canConfirm}} />;
}

function ProjectMaterials({workspaceId,projectId,canConfirm}: {
  workspaceId: string; projectId: string; canConfirm: boolean;
}) {
  const [data, setData] = useState<Data | null>(null);
  const [scrap, setScrap] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const request = useRef<{ body: string; id: string } | null>(null);

  const load = useCallback(async (signal?: AbortSignal) => {
    const response = await fetch(endpoint + "?" + new URLSearchParams({ workspaceId, projectId }), { signal, cache: "no-store" });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || "Could not load the material totals.");
    if (signal?.aborted) return;
    return result as Data;
  }, [workspaceId, projectId]);

  function receive(result?: Data) {
    if (!result) return;
    setData(result);
    const saved = result.latest?.snapshot.materials;
    if (saved) setScrap(current => Object.keys(current).length ? current :
      Object.fromEntries(saved.map(row => [row.itemId, format(row.scrap)])));
  }

  useEffect(() => {
    const controller = new AbortController();
    void load(controller.signal).then(result => { if (!controller.signal.aborted) receive(result); }).catch(cause => {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Could not load the material totals.");
    });
    return () => controller.abort();
  }, [load]);

  async function reload() {
    setBusy(true);
    setError("");
    try {
      receive(await load());
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not refresh material totals.");
    } finally {
      setBusy(false);
    }
  }

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!data || busy) return;
    const payload = {
      workspaceId, projectId, version: data.version,
      scrap: data.rows.map(row => ({ itemId: row.itemId, amount: scrap[row.itemId] || "0" })),
    };
    const body = JSON.stringify(payload);
    if (request.current?.body !== body) request.current = { body, id: crypto.randomUUID() };
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await fetch(endpoint, {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ ...payload, requestId: request.current.id }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not confirm this material closeout.");
      setNotice("Material closeout saved to Knowledge.");
      try {
        receive(await load());
      } catch {
        setError("Refresh to see the saved record.");
      }
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not confirm this material closeout.");
    } finally {
      setBusy(false);
    }
  }

  const hasOpenOrder = data?.rows.some(row => Number(row.open) > 0);
  const hasReservation = data?.rows.some(row => Number(row.reserved) > 0);
  return (
    <section className="space-y-4 rounded-xl border border-[#355979] bg-[#10263E] p-4">
      <button type="button" disabled={busy} onClick={() => void reload()} className="rounded-lg border border-[#87504D] px-3 py-2 text-sm text-[#E47B72]">
        Refresh totals
      </button>
      {error && <p role="alert" className="text-rose-200">{error}</p>}
      {notice && <p role="status" className="text-emerald-200">{notice}</p>}
      {!data && !error && <p role="status">Loading material totals…</p>}
      {data && data.rows.length === 0 && <p>No posted material activity for this job.</p>}
      {!!data?.rows.length && (
        <form onSubmit={confirm} className="space-y-4">
          {(hasOpenOrder || hasReservation) && <div className="space-y-1 text-sm text-amber-200">
            {hasOpenOrder && <p>Receive or cancel the open PO quantities before confirming.</p>}
            {hasReservation && <p>Pull the remaining stock for production or remove its reservations before confirming.</p>}
          </div>}
          <p className="text-sm text-[#A7C4DC]">Record scrap from the stock already pulled. Used quantity is issued minus returned stock and scrap.</p>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[800px] text-left text-sm">
              <thead><tr className="text-[#C7D7EB]">
                {["Material", "Ordered", "Received", "Open PO", "Reserved", "Issued", "Returned", "Scrap"].map(label =>
                  <th key={label} scope="col" className="px-2 py-2">{label}</th>)}
              </tr></thead>
              <tbody>
                {data.rows.map(row => (
                  <tr key={row.itemId} className="border-t border-[#294B6C]">
                    <th scope="row" className="px-2 py-2">{row.name}<span className="block text-xs font-normal text-[#A7C4DC]">{row.unit}</span></th>
                    {[row.ordered, row.received, row.open, row.reserved, row.issued, row.returned].map((value, index) =>
                      <td key={index} className="px-2 py-2 tabular-nums">{format(value)}</td>)}
                    <td className="px-2 py-2">
                      {canConfirm ? <input aria-label={`Scrap for ${row.name} in ${row.unit}`}
                        className="w-24 rounded border border-[#416D91] bg-[#0B2036] px-2 py-1"
                        type="number" min="0" step="0.000001" placeholder="0" disabled={busy}
                        value={scrap[row.itemId] ?? ""} onChange={event => setScrap({ ...scrap, [row.itemId]: event.target.value })} />
                        : format(data.latest?.snapshot.materials.find(saved => saved.itemId === row.itemId)?.scrap ?? "0")}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {canConfirm && <button type="submit" disabled={busy || hasOpenOrder || hasReservation}
            className="rounded-lg bg-[#E47B72] px-3 py-2 text-sm font-semibold text-[#071525] disabled:opacity-50">Confirm material closeout</button>}
        </form>
      )}
      {data?.latest && <section className="space-y-2 border-t border-[#294B6C] pt-4">
        <h2 className="font-semibold">Latest confirmed record</h2>
        <p className="text-sm text-[#A7C4DC]">{new Date(data.latest.confirmedAt).toLocaleString()}</p>
        {data.latest.version !== data.version && <p className="text-sm text-amber-200">Material totals changed after this record was confirmed.</p>}
        <ul className="space-y-1 text-sm">
          {data.latest.snapshot.materials.map(row =>
            <li key={row.itemId}>{row.name} · {format(row.used)} {row.unit} used · {format(row.scrap)} {row.unit} scrap</li>)}
        </ul>
      </section>}
    </section>
  );
}
