"use client";
import {useId,useState} from "react";
import {findMaterials,selectable,stockLabel,quantityLabel,type MaterialChoice} from "@/lib/inventory/materialSelection";

export default function MaterialSearch({choices,selected,choose,disabled,loading}:{
  choices: MaterialChoice[]; selected: MaterialChoice|null; choose:(id:string)=>void;
  disabled:boolean; loading:boolean;
}) {
  const id=useId();
  const [query,setQuery]=useState("");
  const [open,setOpen]=useState(false);
  const [index,setIndex]=useState(-1);
  const rows=findMaterials(choices,query);
  const current=open && rows[index] && selectable(rows[index]) ? index : -1;
  function close(){setIndex(-1);setOpen(false)}
  function pick(m:MaterialChoice){
    if(disabled||!selectable(m))return;
    choose(m.id);setQuery("");close();
  }
  function move(direction:number){
    setOpen(true);
    if(!rows.length)return;
    let i=current<0?(direction>0?-1:0):current;
    for(let j=0;j<rows.length;j++){
      i=(i+direction+rows.length)%rows.length;
      if(selectable(rows[i])){
        setIndex(i);
        requestAnimationFrame(()=>document.getElementById(id+"-"+i)?.scrollIntoView({block:"nearest"}));
        break;
      }
    }
  }
  return <div className="min-w-0 space-y-2 text-sm">
    <label htmlFor={id} className="text-[#BAD3EA]">Search shared materials</label>
    <div className="relative mt-1">
      <input id={id} role="combobox" aria-expanded={open} aria-controls={id+"-list"}
        aria-autocomplete="list" autoComplete="off" disabled={disabled||loading}
        aria-activedescendant={current>=0?id+"-"+current:undefined}
        className="w-full rounded-lg border border-[#406487] bg-[#08182B] py-2.5 pl-3 pr-12 text-white focus:border-[#70DCC8]"
        placeholder={loading?"Loading materials…":"Name, SKU, supplier, category or reference"}
        value={selected?.name??query}
        onFocus={e=>{e.target.select();setOpen(true)}} onClick={()=>setOpen(true)}
        onBlur={close}
        onChange={e=>{choose("");setQuery(e.target.value);setIndex(-1);setOpen(true)}}
        onKeyDown={e=>{
          if(e.nativeEvent.isComposing)return;
          if(e.key==="ArrowDown"||e.key==="ArrowUp"){e.preventDefault();move(e.key==="ArrowDown"?1:-1)}
          if(e.key==="Escape"&&open){e.preventDefault();e.stopPropagation();close()}
          if(e.key==="Enter"){
            e.preventDefault();
            if(!open)setOpen(true);
            else if(current>=0)pick(rows[current]);
            else if(rows.length===1)pick(rows[0]);
          }
        }}/>
      {(selected||query)&&<button type="button" disabled={disabled} aria-label="Clear material"
        className="absolute inset-y-0 right-0 px-4 text-lg text-[#BED9EF]"
        onClick={()=>{setQuery("");choose("");setIndex(-1);document.getElementById(id)?.focus();setOpen(true)}}>×</button>}
    </div>
    {open&&<div className="rounded-lg border border-[#355573] bg-[#091B2D]">
      <p role="status" className="px-3 py-1 text-xs text-[#A7C4DC]">{rows.length===0?"No matching materials":rows.length+" "+(rows.length===1?"result":"results")}</p>
      <div role="listbox" id={id+"-list"} aria-label="Shared materials" className="max-h-56 overflow-y-auto">
        {rows.map((m,i)=><div key={m.id} id={id+"-"+i} role="option" aria-selected={current===i}
          aria-disabled={!selectable(m)} onMouseDown={e=>e.preventDefault()} onClick={()=>pick(m)}
          className={"flex flex-wrap items-center justify-between gap-2 border-t border-[#27445F] px-3 py-2 "+(!selectable(m)?"cursor-not-allowed text-amber-200":current===i?"bg-[#214F69]":"cursor-pointer hover:bg-[#173951]")}>
          <span className="min-w-0 break-words">{m.name} · {m.sku||"No SKU"} · ${m.unitCost.toFixed(2)} / {m.unit}</span>
          <span className="text-xs">{stockLabel(m)}</span>
        </div>)}
      </div>
    </div>}
    {selected&&<div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#30536C] bg-[#0B2035] p-3">
      <div className="min-w-0 break-words">
        <strong>{[selected.sku,selected.reference].filter(Boolean).join(" · ")}</strong>
        <p className="text-[#BFD7EE]">{selected.state==="live"?"Inventory":"Catalog"} · ${selected.unitCost.toFixed(2)} / {selected.unit}</p>
      </div>
      {selected.state==="catalog_only"?<span>Not registered</span>:
        <dl className="flex flex-wrap gap-x-5 gap-y-2 tabular-nums">
          {(["onHand","reserved","available"] as const).map((k,i)=><div key={k}>
            <dt className="text-xs text-[#A7C4DC]">{["On hand","Reserved","Available"][i]}</dt>
            <dd className={i===2?"font-semibold text-[#81E4BF]":""}>{quantityLabel(selected[k],selected.unit)}</dd>
          </div>)}
        </dl>}
    </div>}
  </div>;
}
