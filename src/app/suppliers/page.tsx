"use client";

import { useState } from "react";

import {
  ModulePage,
  ModuleHeader,
  MetricCard,
  Panel,
  StatusBadge,
  ActionButton,
  DataTable,
  DemoBanner,
  SearchInput,
  type TableColumn,
} from "@/components/ui/OpossumUI";

import { getModuleDefinition } from "@/lib/config/modules";

const definition = getModuleDefinition("suppliers");

type Supplier = {
  id: string;
  name: string;
  category: string;
  leadTime: string;
  status: "Preferred" | "Active" | "Review";
};

type PurchaseOrder = {
  id: string;
  reference: string;
  supplier: string;
  description: string;
  amount: number;
  status: "Draft" | "Ordered" | "In Transit" | "Received";
};

const initialSuppliers: Supplier[] = [
  { id: "1", name: "Hardwood Materials Co. (Demo)", category: "Hardwood Lumber", leadTime: "5 days", status: "Preferred" },
  { id: "2", name: "Industrial Metals Co. (Demo)", category: "Steel and Aluminum", leadTime: "3 days", status: "Preferred" },
  { id: "3", name: "Precision Hardware Co. (Demo)", category: "Hardware", leadTime: "4 days", status: "Active" },
  { id: "4", name: "Surface Finishing Co. (Demo)", category: "Finishes", leadTime: "7 days", status: "Active" },
  { id: "5", name: "Workshop Supply Co. (Demo)", category: "Consumables", leadTime: "Not established", status: "Review" },
];

const initialOrders: PurchaseOrder[] = [
  { id: "1", reference: "PO-001", supplier: "Hardwood Materials Co. (Demo)", description: "White oak lumber", amount: 1240, status: "Ordered" },
  { id: "2", reference: "PO-002", supplier: "Industrial Metals Co. (Demo)", description: "Steel tubing", amount: 680, status: "In Transit" },
  { id: "3", reference: "PO-003", supplier: "Precision Hardware Co. (Demo)", description: "Furniture fasteners", amount: 285, status: "Draft" },
  { id: "4", reference: "PO-004", supplier: "Surface Finishing Co. (Demo)", description: "Hardwax oil", amount: 420, status: "Received" },
];

function money(value: number) {
  return value.toLocaleString("en-US", { style: "currency", currency: "USD" });
}

export default function SuppliersPage() {
  const [suppliers, setSuppliers] = useState(initialSuppliers);
  const [orders, setOrders] = useState(initialOrders);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<"suppliers" | "orders">("suppliers");
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [newCategory, setNewCategory] = useState("");

  const outstanding = orders.filter((order) =>
    order.status === "Ordered" || order.status === "In Transit"
  );

  const supplierColumns: TableColumn<Supplier>[] = [
    { key: "name", label: "Supplier", render: (supplier) => supplier.name },
    { key: "category", label: "Category", render: (supplier) => supplier.category },
    { key: "leadTime", label: "Lead Time", render: (supplier) => supplier.leadTime },
    { key: "status", label: "Status", render: (supplier) => <StatusBadge tone={supplier.status === "Preferred" ? "success" : supplier.status === "Review" ? "warning" : "info"}>{supplier.status}</StatusBadge> },
  ];

  const orderColumns: TableColumn<PurchaseOrder>[] = [
    { key: "reference", label: "Reference", render: (order) => <span className="font-mono text-[#E6D58A]">{order.reference}</span> },
    { key: "supplier", label: "Supplier", render: (order) => order.supplier },
    { key: "description", label: "Materials", render: (order) => order.description },
    { key: "amount", label: "Order Value", align: "right", render: (order) => money(order.amount) },
    { key: "status", label: "Status", render: (order) => <StatusBadge tone={order.status === "Received" ? "success" : order.status === "Draft" ? "neutral" : "info"}>{order.status}</StatusBadge> },
    {
      key: "actions",
      label: "Actions",
      render: (order) => (
        <ActionButton
          disabled={order.status === "Received"}
          onClick={() => setOrders((current) => current.map((row) => {
            if (row.id !== order.id) return row;
            const status = row.status === "Draft" ? "Ordered" : row.status === "Ordered" ? "In Transit" : "Received";
            return { ...row, status };
          }))}
        >
          {order.status === "Draft" ? "Mark Ordered" : order.status === "Ordered" ? "Mark Shipped" : order.status === "In Transit" ? "Mark Received" : "Received"}
        </ActionButton>
      ),
    },
  ];

  return (
    <ModulePage>
      <ModuleHeader module={definition} actions={<ActionButton variant="primary" onClick={() => {
        setCreating(!creating);
        setTab("suppliers");
      }}>+ New Supplier</ActionButton>} />

      <DemoBanner description="Illustrative supplier and purchasing records. No orders are transmitted and no inventory balances are changed." />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Supplier Records" value={suppliers.length} color="#E6D58A" />
        <MetricCard label="Preferred Suppliers" value={suppliers.filter((supplier) => supplier.status === "Preferred").length} color="#80D5A7" />
        <MetricCard label="Open Purchase Orders" value={outstanding.length} color="#60A5FA" />
        <MetricCard label="Outstanding Commitments" value={money(outstanding.reduce((sum, order) => sum + order.amount, 0))} color="#F2B86B" />
      </div>

      {creating && (
        <Panel title="Create Supplier Record">
          <form className="grid items-end gap-3 md:grid-cols-3" onSubmit={(event) => {
            event.preventDefault();
            if (!newName.trim() || !newCategory.trim()) return;
            setSuppliers((current) => [...current, {
              id: crypto.randomUUID(),
              name: newName.trim(),
              category: newCategory.trim(),
              leadTime: "Not established",
              status: "Review",
            }]);
            setNewName("");
            setNewCategory("");
            setCreating(false);
          }}>
            <label className="space-y-2 text-xs text-[#A7C4DC]">
              <span>Supplier Name</span>
              <input required className="w-full rounded-lg border border-[#315574] bg-[#08182B] px-3 py-2.5 text-sm" value={newName} onChange={(event) => setNewName(event.target.value)} />
            </label>
            <label className="space-y-2 text-xs text-[#A7C4DC]">
              <span>Category</span>
              <input required className="w-full rounded-lg border border-[#315574] bg-[#08182B] px-3 py-2.5 text-sm" value={newCategory} onChange={(event) => setNewCategory(event.target.value)} />
            </label>
            <ActionButton type="submit" variant="primary">Add Supplier</ActionButton>
          </form>
        </Panel>
      )}

      <div className="flex flex-wrap gap-3">
        <ActionButton aria-pressed={tab === "suppliers"} variant={tab === "suppliers" ? "primary" : "secondary"} onClick={() => { setTab("suppliers"); setQuery(""); }}>Supplier Directory</ActionButton>
        <ActionButton aria-pressed={tab === "orders"} variant={tab === "orders" ? "primary" : "secondary"} onClick={() => { setTab("orders"); setQuery(""); }}>Purchase Orders</ActionButton>
      </div>

      <Panel
        title={tab === "suppliers" ? "Supplier Directory" : "Purchase Order Management"}
        actions={<div className="w-64 max-w-full"><SearchInput value={query} onChange={(event) => setQuery(event.target.value)} /></div>}
      >
        {tab === "suppliers" ? (
          <DataTable columns={supplierColumns} rows={suppliers.filter((supplier) => `${supplier.name} ${supplier.category} ${supplier.status}`.toLowerCase().includes(query.toLowerCase()))} rowKey={(supplier) => supplier.id} />
        ) : (
          <DataTable columns={orderColumns} rows={orders.filter((order) => `${order.reference} ${order.supplier} ${order.description} ${order.status}`.toLowerCase().includes(query.toLowerCase()))} rowKey={(order) => order.id} />
        )}
      </Panel>

      <Panel title="Purchasing Pipeline">
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {(["Draft", "Ordered", "In Transit", "Received"] as const).map((status) => (
            <div key={status} className="rounded-xl border border-[#315574] bg-[#08182B] p-5">
              <StatusBadge tone={status === "Received" ? "success" : "info"}>{status}</StatusBadge>
              <p className="mt-4 text-3xl font-bold">{orders.filter((order) => order.status === status).length}</p>
              <p className="mt-2 text-sm text-[#E6D58A]">{money(orders.filter((order) => order.status === status).reduce((sum, order) => sum + order.amount, 0))}</p>
            </div>
          ))}
        </div>
      </Panel>
    </ModulePage>
  );
}