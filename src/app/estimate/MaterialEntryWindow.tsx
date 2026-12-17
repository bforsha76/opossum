"use client";

import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { MaterialEntryContext } from "./materialEntryContext";

const InventoryPage = lazy(() => import("../inventory/page"));

export function MaterialEntryWindow({ workspaceId, onSaved, onReturn }: {
  workspaceId: string;
  onSaved: (id: string) => void;
  onReturn: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const dirty = useRef(false);
  const [savedName, setSavedName] = useState("");
  useEffect(() => {
    const node = dialog.current;
    node?.showModal();
    return () => node?.close();
  }, []);

  function returnToEstimate() {
    if (!dirty.current || window.confirm("Discard the unsaved material and return to your estimate?")) onReturn();
  }

  return <dialog ref={dialog} aria-labelledby="create-estimate-material"
    onCancel={e => { e.preventDefault(); returnToEstimate(); }}
    className="fixed inset-0 m-auto max-h-[90dvh] w-[min(62rem,96vw)] max-w-none overflow-auto rounded-xl border border-[#41617c] bg-[#0b2036] text-white backdrop:bg-black/70">
    <header className="sticky top-0 z-10 flex items-center justify-between gap-3 border-b border-[#355979] bg-[#102438] p-4">
      <h2 id="create-estimate-material" className="text-xl font-semibold">Create Material</h2>
      <button type="button" onClick={returnToEstimate} className="rounded-lg border border-[#41617c] px-3 py-2">Return to Estimate</button>
    </header>
    <div className="p-4">{savedName
      ? <p role="status">{savedName} was saved to Inventory and is available in this estimate.</p>
      : <MaterialEntryContext.Provider value={{ workspaceId, dirty, onSaved(id, name) {
          dirty.current = false;
          setSavedName(name);
          onSaved(id);
        } }}>
          <Suspense fallback={<p role="status">Loading material form…</p>}><InventoryPage /></Suspense>
        </MaterialEntryContext.Provider>}
    </div>
  </dialog>;
}
