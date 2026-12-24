"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ModuleHeader, ModulePage } from "@/components/ui/OpossumUI";
import { getModuleDefinition } from "@/lib/config/modules";

type Item = { id: string; name: string; unit: string };
type Supplier = { id: string; name: string; email: string | null };
type Location = { id: string; name: string };
import {OperationsOverview} from "@/components/OperationsOverview";
type OrderLine = {
  itemId: string;
  name: string;
  unit: string;
  ordered: string;
  received: string;
  remaining: string;
  unitCost: string | null;
  jobs: { id: string; reference: string; name: string }[];
  receipts: { id: string; quantity: string; location: string; reserved: boolean }[];
};
type Order = {
  id: string;
  number: string;
  supplier: string;
  projectId: string | null;
  requiresProjectReview: boolean;
  status: "draft" | "ordered" | "received" | "cancelled";
  expectedOn: string | null;
  notes: string;
  lines: OrderLine[];
};
type Data = {
  items: Item[];
  suppliers: Supplier[];
  locations: Location[];
  projects: { id: string; name: string; reference: string }[];
  orders: Order[];
};
type DraftLine = { key: number; itemId: string; quantity: string; unitCost: string };

const inputStyle = "mt-1 w-full rounded-lg border border-[#3A5268] bg-[#0B1A2B] px-3 py-2 text-sm";
const panelStyle = "rounded-xl border border-[#294B6C] bg-[#10243B] p-4 sm:p-6";
const buttonStyle = "rounded-lg border border-[#64705C] px-3 py-2 text-sm font-semibold text-[#E6D58A] hover:bg-[#2B3941] disabled:opacity-50";
const display = (value: string) => value.replace(/(\.\d*?)0+$/, "$1").replace(/\.$/, "");

async function load(workspaceId: string, signal?: AbortSignal): Promise<Data> {
  const query = new URLSearchParams({ workspaceId });
  const response = await fetch(`/api/suppliers?${query}`, { cache: "no-store", signal });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || "Could not load suppliers.");
  return data;
}

function ReceiptForm({ order, line, locations, disabled, send }: {
  order: Order;
  line: OrderLine;
  locations: Location[];
  disabled: boolean;
  send: (input: Record<string, unknown>) => Promise<boolean>;
}) {
  const [received, setReceived] = useState("");
  const [locationId, setLocationId] = useState("");
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (await send({ action: "receive", orderId: order.id, itemId: line.itemId, locationId, quantity: received.trim() })) {
      setReceived("");
    }
  }
  return (
    <form onSubmit={(event) => void submit(event)} className="mt-2 flex flex-wrap items-end gap-2">
      <label className="w-36 text-xs">
        Quantity received
        <input required inputMode="decimal" value={received} onChange={(event) => setReceived(event.target.value)}
          className={inputStyle} disabled={disabled} />
      </label>
      <label className="min-w-48 text-xs">
        Stock location
        <select required value={locationId} onChange={(event) => setLocationId(event.target.value)}
          className={inputStyle} disabled={disabled}>
          <option value="">Choose a location</option>
          {locations.map((location) => <option key={location.id} value={location.id}>{location.name}</option>)}
        </select>
      </label>
      <button type="submit" className={buttonStyle} disabled={disabled || locations.length === 0}>{order.projectId ? "Receive and reserve" : "Receive stock"}</button>
    </form>
  );
}

function purchasingSummary(orders:Order[],now:Date){
 const today=[now.getFullYear(),String(now.getMonth()+1).padStart(2,"0"),String(now.getDate()).padStart(2,"0")].join("-");
 const groups=["All POs","Drafts","Open","Partial","Overdue"];
 function matches(o:Order,g:string){
  if(g==="All POs")return true;
  if(g==="Drafts")return o.status==="draft";
  if(o.status!=="ordered"||!o.lines.some(l=>Number(l.remaining)>0))return false;
  if(g==="Partial")return o.lines.some(l=>Number(l.received)>0);
  if(g==="Overdue")return !!o.expectedOn&&o.expectedOn.slice(0,10)<today;
  return g==="Open";
 }
 const open=orders.filter(o=>matches(o,"Open")).flatMap(o=>o.lines.filter(l=>Number(l.remaining)>0));
 const missing=open.filter(l=>l.unitCost==null).length;
 const value=open.reduce((sum,l)=>sum+Number(l.remaining)*Number(l.unitCost??0),0);
 return {matches,metrics:groups.map(label=>({label,count:orders.filter(o=>matches(o,label)).length})),
 summary:"Open value "+value.toLocaleString("en-US",{style:"currency",currency:"USD"})+(missing?" · "+missing+" unpriced lines excluded":"")};
}
import ChangeQueue from "@/components/ChangeQueue";
export default function SuppliersClient({ workspaceId, canManage, seedItem, seedQuantity }: {
  workspaceId: string; canManage: boolean; seedItem: string; seedQuantity: string;
}) {
  const [data, setData] = useState<Data | null>(null);
  const [orderGroup,setOrderGroup]=useState("All POs");
  const overview=purchasingSummary(data?.orders??[],new Date());
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [draftOpen, setDraftOpen] = useState(Boolean(seedItem));
  const [supplierOpen, setSupplierOpen] = useState(false);
  const [supplierName, setSupplierName] = useState("");
  const [supplierEmail, setSupplierEmail] = useState("");
  const [supplierId, setSupplierId] = useState("");
  const [projectId, setProjectId] = useState("");
  const [expectedOn, setExpectedOn] = useState("");
  const [notes, setNotes] = useState("");
  const [lines, setLines] = useState<DraftLine[]>([{ key: 0, itemId: seedItem, quantity: seedQuantity, unitCost: "" }]);
  const nextLine = useRef(1);
  const inFlight = useRef(false);
  const retry = useRef<{ signature: string; id: string } | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    void load(workspaceId, controller.signal).then((value) => {
      if (!controller.signal.aborted) setData(value);
    }).catch((cause: unknown) => {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : "Could not load suppliers.");
    });
    return () => controller.abort();
  }, [workspaceId]);

  async function send(input: Record<string, unknown>) {
    if (!canManage || inFlight.current) return false;
    inFlight.current = true;
    setBusy(true);
    setError("");
    setNotice("");
    const signature = JSON.stringify(input);
    const requestId = retry.current?.signature === signature ? retry.current.id : crypto.randomUUID();
    retry.current = { signature, id: requestId };
    try {
      const response = await fetch("/api/suppliers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workspaceId, requestId, ...input }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Could not save the purchasing action.");
      retry.current = null;
      setNotice(input.action === "receive"
        ? result.reserved ? "Receipt posted and stock reserved for the project." : "Receipt posted to Inventory."
        : "Saved.");
      try {
        setData(await load(workspaceId));
      } catch {
        setError("Saved successfully. Refresh the page to see the latest order details.");
      }
      return true;
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not save the purchasing action.");
      return false;
    } finally {
      inFlight.current = false;
      setBusy(false);
    }
  }

  async function addSupplier(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (await send({ action: "supplier", name: supplierName, email: supplierEmail })) {
      setSupplierName("");
      setSupplierEmail("");
      setSupplierOpen(false);
    }
  }

  async function saveDraft(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const materials = lines.map(({ itemId, quantity, unitCost }) => ({ itemId, quantity: quantity.trim(), unitCost: unitCost.trim() }));
    if (await send({ action: "draft", supplierId, projectId, expectedOn, notes, lines: materials })) {
      setDraftOpen(false);
      setLines([{ key: 0, itemId: "", quantity: "", unitCost: "" }]);
      setProjectId("");
      setExpectedOn("");
      setNotes("");
    }
  }

  function changeLine(key: number, patch: Partial<DraftLine>) {
    setLines((current) => current.map((line) => line.key === key ? { ...line, ...patch } : line));
  }

  return (
    <ModulePage>
      <ModuleHeader module={getModuleDefinition("suppliers")} actions={canManage && (
        <div className="flex flex-wrap justify-end gap-2">
          <button id="create-purchase-order" type="button" className="rounded-lg bg-[#E6D58A] px-3 py-2 text-sm font-semibold text-[#08182B] disabled:opacity-50"
            aria-expanded={draftOpen} disabled={!data || busy} onClick={() => setDraftOpen(!draftOpen)}>New Purchase Order</button>
          <button id="create-supplier" type="button" className={buttonStyle} aria-expanded={supplierOpen}
            disabled={!data || busy} onClick={() => setSupplierOpen(!supplierOpen)}>New Supplier</button>
        </div>
      )} />
      <div className="flex flex-wrap gap-3">
        <Link href="/inventory" className={buttonStyle}>Inventory</Link>
        <Link href="/suppliers/price-book" className={buttonStyle}>Price Book</Link>
      </div>
      {error && <p role="alert" className="rounded-lg border border-red-400/40 bg-red-950/40 p-3 text-red-200">{error}</p>}
      {notice && <p role="status" className="rounded-lg border border-green-400/35 bg-green-950/40 p-3 text-green-200">{notice}</p>}
      {!data && !error && <p role="status">Loading suppliers and purchase orders…</p>}
      {data && (
        <>
          <OperationsOverview metrics={overview.metrics} selected={orderGroup}
            summary={data.suppliers.length+" suppliers · "+overview.summary}
            choose={key=>{setOrderGroup(key);document.getElementById("po-queue")?.scrollIntoView({block:"start"})}}/>

{canManage&&<ChangeQueue key={workspaceId} workspaceId={workspaceId} team="purchase"/>}
<section className={panelStyle}>
            <h2 className="text-lg font-semibold">Suppliers</h2>
            <ul className="mt-3 flex flex-wrap gap-x-8 gap-y-2">
              {data.suppliers.map((supplier) => (
                <li key={supplier.id} className="text-sm">{supplier.name}{supplier.email && <span className="ml-2 text-[#AFC7DC]">{supplier.email}</span>}</li>
              ))}
            </ul>
            {data.suppliers.length === 0 && <p className="text-sm text-[#AFC7DC]">No suppliers saved yet.</p>}
            {canManage && supplierOpen && <form onSubmit={(event) => void addSupplier(event)} className="mt-4 flex flex-wrap items-end gap-3">
              <label className="text-sm">Supplier name
                <input required maxLength={150} value={supplierName} onChange={(event) => setSupplierName(event.target.value)} className={inputStyle} />
              </label>
              <label className="text-sm">Contact email (optional)
                <input type="email" maxLength={254} value={supplierEmail} onChange={(event) => setSupplierEmail(event.target.value)} className={inputStyle} />
              </label>
              <button type="submit" disabled={busy} className={buttonStyle}>Add Supplier</button>
            </form>}
          </section>
          {canManage && draftOpen && (
            <section className={panelStyle}>
              <h2 className="text-lg font-semibold">Draft purchase order</h2>
              <form onSubmit={(event) => void saveDraft(event)} className="mt-3 space-y-4">
                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="text-sm">Supplier
                    <select required value={supplierId} onChange={(event) => setSupplierId(event.target.value)} className={inputStyle}>
                      <option value="">Choose a supplier</option>
                      {data.suppliers.map((supplier) => <option key={supplier.id} value={supplier.id}>{supplier.name}</option>)}
                    </select>
                  </label>
                  <label className="text-sm">Project
                    <select value={projectId} onChange={(event) => setProjectId(event.target.value)} className={inputStyle}>
                      <option value="">Unallocated stock</option>
                      {data.projects.map((project) => <option key={project.id} value={project.id}>
                        {project.reference} · {project.name}
                      </option>)}
                    </select>
                  </label>
                  <label className="text-sm">Expected delivery (optional)
                    <input type="date" value={expectedOn} onChange={(event) => setExpectedOn(event.target.value)} className={inputStyle} />
                  </label>
                </div>
                {projectId && <p className="text-sm text-[#AFC7DC]">Choose items matched to this project’s awarded materials. Receipts are reserved for the project at the selected stock location.</p>}
                {lines.map((line, index) => (
                  <div key={line.key} className="grid gap-2 rounded-lg border border-[#294B6C] p-3 md:grid-cols-[2fr_1fr_1fr_auto] md:items-end">
                    <label className="text-sm">Item {index + 1}
                      <select required value={line.itemId} onChange={(event) => changeLine(line.key, { itemId: event.target.value })} className={inputStyle}>
                        <option value="">Choose inventory item</option>
                        {data.items.map((item) => <option key={item.id} value={item.id}>{item.name} · {item.unit}</option>)}
                      </select>
                    </label>
                    <label className="text-sm">Quantity
                      <input required inputMode="decimal" value={line.quantity} onChange={(event) => changeLine(line.key, { quantity: event.target.value })} className={inputStyle} />
                    </label>
                    <label className="text-sm">Unit cost (optional)
                      <input inputMode="decimal" value={line.unitCost} onChange={(event) => changeLine(line.key, { unitCost: event.target.value })} className={inputStyle} />
                    </label>
                    <button type="button" disabled={lines.length === 1 || busy} onClick={() => setLines((current) => current.filter((item) => item.key !== line.key))}
                      className={buttonStyle}>Remove</button>
                  </div>
                ))}
                <button type="button" className={buttonStyle} disabled={lines.length >= 50 || busy}
                  onClick={() => {
                    const key = nextLine.current++;
                    setLines((current) => [...current, { key, itemId: "", quantity: "", unitCost: "" }]);
                  }}>Add item</button>
                <label className="block text-sm">Order notes (optional)
                  <textarea value={notes} maxLength={2000} rows={2} onChange={(event) => setNotes(event.target.value)} className={inputStyle} />
                </label>
                <button type="submit" disabled={busy || !data.suppliers.length || !data.items.length} className={buttonStyle}>Save draft</button>
              </form>
            </section>
          )}
          <section className={panelStyle}>
            <div id="po-queue" className="flex scroll-mt-24 flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-semibold">Purchase orders · {orderGroup}</h2>
              {orderGroup!=="All POs"&&<button type="button" className={buttonStyle} onClick={()=>setOrderGroup("All POs")}>Show all orders</button>}
            </div>
            {data.orders.length>0&&!data.orders.some(o=>overview.matches(o,orderGroup))&&<p role="status">No matching orders.</p>}
            {data.orders.length === 0 && <p className="mt-2 text-sm text-[#AFC7DC]">No purchase orders saved yet.</p>}
            <div className="mt-3 space-y-3">
              {data.orders.map((order) => {
                const partial = order.status === "ordered" && order.lines.some((line) => Number(line.received) > 0);
                return (
                  <details hidden={!overview.matches(order,orderGroup)} key={order.id} className="rounded-lg border border-[#355979] p-3">
                    <summary className="cursor-pointer text-sm font-semibold">
                      PO-{order.number.padStart(5, "0")} · {order.supplier} · <span className="capitalize">{partial ? "Partially received" : order.status}</span>
                      {overview.matches(order,"Overdue")&&<span className="ml-2 text-[#FFA69A]">Overdue</span>}
                      {order.expectedOn && <span className="ml-2 font-normal text-[#AFC7DC]">Expected {order.expectedOn}</span>}
                    </summary>
                    {order.notes && <p className="mt-2 whitespace-pre-wrap text-sm">{order.notes}</p>}
                    <ul className="mt-3 space-y-2">
                      {order.lines.map((line) => (
                        <li key={line.itemId} className="rounded-lg border border-[#294B6C] p-3">
                          <p className="text-sm font-semibold">{line.name}</p>
                          <p className="mt-1 text-sm text-[#AFC7DC]">
                            {display(line.ordered)} {line.unit} ordered · {display(line.received)} received · {display(line.remaining)} {order.status === "cancelled" ? "cancelled" : "open"}
                            {line.unitCost !== null && ` · ${line.unitCost} per ${line.unit}`}
                          </p>
                          {line.jobs.map((job) => (
                            <Link key={job.id} href={`/projects/${job.id}`} className="mt-1 block text-xs text-[#93C5FD] hover:underline">{job.reference} · {job.name}</Link>
                          ))}
                          {line.receipts.map((receipt) => (
                            <p key={receipt.id} className="mt-1 text-xs text-[#AFC7DC]">Received {display(receipt.quantity)} {line.unit} at {receipt.location}{receipt.reserved && " · Reserved on receipt"}</p>
                          ))}
                          {canManage && order.status === "ordered" && Number(line.remaining) > 0 &&
                            <ReceiptForm order={order} line={line} locations={data.locations} disabled={busy} send={send} />}
                        </li>
                      ))}
                    </ul>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {canManage && order.status === "draft" &&
                        (order.requiresProjectReview ? <Link href="/projects" className={buttonStyle}>Review in Projects</Link> : <button type="button" disabled={busy} className={buttonStyle} onClick={() => void send({ action: "order", orderId: order.id })}>Mark ordered</button>)}
                      {canManage && (order.status === "draft" || order.status === "ordered") &&
                        <button type="button" disabled={busy} className={buttonStyle} onClick={() => {
                          if (window.confirm("Cancel the open quantities on this purchase order? Existing receipts stay posted.")) {
                            void send({ action: "cancel", orderId: order.id });
                          }
                        }}>{order.status === "draft" ? "Cancel draft" : "Cancel remaining quantities"}</button>}
                    </div>
                  </details>
                );
              })}
            </div>
          </section>
        </>
      )}
    </ModulePage>
  );
}

// OPOSSUM Operations dashboards v1

// OPOSSUM change handoff 069
