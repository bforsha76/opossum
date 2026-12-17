"use client";

import { useId, useRef, useState } from "react";

import { starterCategories, type StarterMaterial } from "./starterMaterials";

type Category = (typeof starterCategories)[number];
const button = "rounded-lg border border-[#416D91] px-3 py-2 text-sm font-medium hover:bg-[#183552]";

export default function StarterMaterialLibrary({ onSelect }: {
  onSelect: (material: StarterMaterial) => void;
}) {
  const [category, setCategory] = useState<Category | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();

  return (
    <div className="space-y-3 rounded-xl border border-[#294B6C] bg-[#091B2D] p-4">
      <h3 className="font-semibold">Starter Material Library</h3>
      <div className="flex flex-wrap gap-2">
        {starterCategories.map((item) => (
          <button key={item.name} type="button" className={button} aria-haspopup="dialog" onClick={() => {
            setCategory(item);
            dialog.current?.showModal();
          }}>{item.name}</button>
        ))}
      </div>
      <dialog ref={dialog} aria-labelledby={titleId}
        className="m-auto max-h-[85vh] w-11/12 max-w-3xl overflow-y-auto rounded-xl border border-[#416D91] bg-[#10263E] p-5 text-[#E8F2FF] backdrop:bg-black/65">
        <div className="flex items-center justify-between gap-3">
          <h4 id={titleId} className="text-xl font-semibold">{category?.name}</h4>
          <button type="button" className={button} onClick={() => dialog.current?.close()}>Close</button>
        </div>
        <p className="mt-2 text-sm text-[#A7C4DC]">Choose a material to fill in its details. Enter your price before saving it for estimates.</p>
        <ul className="mt-3 divide-y divide-[#294B6C]">
          {category?.materials.map((material) => (
            <li key={material.sku}>
              <button type="button" className="block w-full rounded-lg px-3 py-2 text-left hover:bg-[#183552]" onClick={() => {
                dialog.current?.close();
                onSelect(material);
              }}>
                <span className="block font-medium">{material.name}</span>
                <span className="text-xs text-[#A7C4DC]">{material.sku} · {material.unit}</span>
              </button>
            </li>
          ))}
        </ul>
      </dialog>
    </div>
  );
}
