"use client";

import { useState } from "react";

import {
  ModulePage,
  ModuleHeader,
  MetricCard,
  Panel,
  StatusBadge,
  ActionButton,
  SearchInput,
  DataTable,
  ProgressBar,
  DemoBanner,
  type TableColumn,
} from "@/components/ui/OpossumUI";

import { getModuleDefinition } from "@/lib/config/modules";

const definition = getModuleDefinition("finance");

const accent = "#B8C6D9";

type Transaction = {
  id: string;
  description: string;
  category: string;
  type: "Income" | "Expense";
  amount: number;
};

const initialTransactions: Transaction[] = [
  { id: "1", description: "Conference table deposit", category: "Project Revenue", type: "Income", amount: 6250 },
  { id: "2", description: "Hardwood materials", category: "Materials", type: "Expense", amount: 1240 },
  { id: "3", description: "Custom furniture payment", category: "Product Revenue", type: "Income", amount: 4800 },
  { id: "4", description: "Shop operating expenses", category: "Operations", type: "Expense", amount: 1850 },
  { id: "5", description: "Manufacturing labor", category: "Labor", type: "Expense", amount: 2600 },
  { id: "6", description: "Retail product sales", category: "Product Revenue", type: "Income", amount: 2100 },
  { id: "7", description: "Digital advertising", category: "Marketing", type: "Expense", amount: 420 },
];

const initialBudgets = [
  { name: "Materials", budget: 5000 },
  { name: "Labor", budget: 8000 },
  { name: "Operations", budget: 3000 },
  { name: "Marketing", budget: 1000 },
];

const obligations = [
  { name: "Customer invoices outstanding", amount: 8600, type: "Receivable" },
  { name: "Supplier invoices outstanding", amount: 1920, type: "Payable" },
  { name: "Upcoming operating expenses", amount: 1850, type: "Payable" },
];

const inputClass =
  "w-full rounded-lg border border-[#315574] bg-[#08182B] px-3 py-2.5 text-sm text-[#E8F2FF]";

function money(value: number) {
  return value.toLocaleString("en-US", {
    style: "currency",
    currency: "USD",
  });
}

export default function FinancePage() {
  const [transactions, setTransactions] = useState(initialTransactions);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("All");
  const [creating, setCreating] = useState(false);
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState("Materials");
  const [type, setType] = useState<Transaction["type"]>("Expense");
  const [amount, setAmount] = useState("");
  const [openingCash, setOpeningCash] = useState(15000);

  const income = transactions
    .filter((item) => item.type === "Income")
    .reduce((sum, item) => sum + item.amount, 0);

  const expenses = transactions
    .filter((item) => item.type === "Expense")
    .reduce((sum, item) => sum + item.amount, 0);

  const net = income - expenses;
  const closingCash = openingCash + net;

  const receivables = obligations
    .filter((item) => item.type === "Receivable")
    .reduce((sum, item) => sum + item.amount, 0);

  const payables = obligations
    .filter((item) => item.type === "Payable")
    .reduce((sum, item) => sum + item.amount, 0);

  const columns: TableColumn<Transaction>[] = [
    {
      key: "description",
      label: "Transaction",
      render: (item) => item.description,
    },
    {
      key: "category",
      label: "Category",
      render: (item) => item.category,
    },
    {
      key: "type",
      label: "Type",
      render: (item) => (
        <StatusBadge tone={item.type === "Income" ? "success" : "warning"}>
          {item.type}
        </StatusBadge>
      ),
    },
    {
      key: "amount",
      label: "Amount",
      align: "right",
      render: (item) => (
        <span className={item.type === "Income" ? "text-[#80D5A7]" : "text-[#F2B86B]"}>
          {item.type === "Expense" ? "-" : "+"}{money(item.amount)}
        </span>
      ),
    },
  ];

  return (
    <ModulePage>
      <ModuleHeader
        module={definition}
        actions={
          <ActionButton
            variant="primary"
            style={{ backgroundColor: accent, color: "#071525" }}
            onClick={() => setCreating(!creating)}
          >
            + New Transaction
          </ActionButton>
        }
      />

      <DemoBanner description="Interactive financial management prototype. All transactions and balances are illustrative and do not represent actual company finances." />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Total Income" value={money(income)} color="#80D5A7" />
        <MetricCard label="Total Expenses" value={money(expenses)} color="#F2B86B" />
        <MetricCard label="Net Cash Movement" value={money(net)} color={net >= 0 ? "#80D5A7" : "#F87171"} />
        <MetricCard label="Cash Position" value={money(closingCash)} color={accent} />
      </div>

      {creating && (
        <Panel title="Record Demonstration Transaction">
          <form
            className="grid items-end gap-3 md:grid-cols-2 xl:grid-cols-5"
            onSubmit={(event) => {
              event.preventDefault();

              const value = Number(amount);

              if (
                !description.trim() ||
                !Number.isFinite(value) ||
                value <= 0 ||
                value > 1000000000
              ) return;

              setTransactions((current) => [
                ...current,
                {
                  id: crypto.randomUUID(),
                  description: description.trim(),
                  category,
                  type,
                  amount: value,
                },
              ]);

              setDescription("");
              setAmount("");
              setCreating(false);
            }}
          >
            <label className="space-y-2 text-xs text-[#A7C4DC]">
              <span>Description</span>
              <input required className={inputClass} value={description} onChange={(event) => setDescription(event.target.value)} />
            </label>

            <label className="space-y-2 text-xs text-[#A7C4DC]">
              <span>Type</span>
              <select className={inputClass} value={type} onChange={(event) => {
                const next = event.target.value as Transaction["type"];
                setType(next);
                setCategory(next === "Income" ? "Project Revenue" : "Materials");
              }}>
                <option>Income</option>
                <option>Expense</option>
              </select>
            </label>

            <label className="space-y-2 text-xs text-[#A7C4DC]">
              <span>Category</span>
              <select className={inputClass} value={category} onChange={(event) => setCategory(event.target.value)}>
                {(type === "Income"
                  ? ["Project Revenue", "Product Revenue", "Other Income"]
                  : ["Materials", "Labor", "Operations", "Marketing", "Other Expense"]
                ).map((item) => <option key={item}>{item}</option>)}
              </select>
            </label>

            <label className="space-y-2 text-xs text-[#A7C4DC]">
              <span>Amount ($)</span>
              <input required type="number" min="0.01" step="0.01" className={inputClass} value={amount} onChange={(event) => setAmount(event.target.value)} />
            </label>

            <ActionButton
              type="submit"
              variant="primary"
              style={{ backgroundColor: accent, color: "#071525" }}
            >
              Add Transaction
            </ActionButton>
          </form>
        </Panel>
      )}

      <div className="grid gap-5 xl:grid-cols-2">
        <Panel title="Cash Flow Overview">
          <div className="space-y-5">
            <label className="block space-y-2 text-sm text-[#A7C4DC]">
              <span>Opening Cash Balance ($)</span>
              <input
                type="number"
                step="0.01"
                className={inputClass}
                value={openingCash}
                onChange={(event) => {
                  const value = Number(event.target.value);
                  if (Number.isFinite(value)) setOpeningCash(value);
                }}
              />
            </label>

            <div className="space-y-3">
              {[
                ["Opening Cash", openingCash],
                ["Income", income],
                ["Expenses", -expenses],
                ["Closing Cash", closingCash],
              ].map(([label, value]) => (
                <div key={String(label)} className="flex justify-between gap-4 border-b border-[#315574] pb-3 text-sm">
                  <span className="text-[#A7C4DC]">{label}</span>
                  <span className="font-semibold">{money(Number(value))}</span>
                </div>
              ))}
            </div>

            <div className="rounded-xl border border-[#315574] bg-[#08182B] p-4">
              <p className="text-xs uppercase tracking-wider text-[#91ACC5]">
                Illustrative projected cash after obligations
              </p>

              <p className="mt-3 text-3xl font-bold" style={{ color: accent }}>
                {money(closingCash + receivables - payables)}
              </p>
            </div>
          </div>
        </Panel>

        <Panel title="Operating Budgets">
          <div className="space-y-5">
            {initialBudgets.map((budget) => {
              const spent = transactions
                .filter((item) => item.type === "Expense" && item.category === budget.name)
                .reduce((sum, item) => sum + item.amount, 0);

              const utilization = spent / budget.budget * 100;

              return (
                <div key={budget.name} className="space-y-2">
                  <div className="flex justify-between text-sm">
                    <span>{budget.name}</span>
                    <span className="text-[#A7C4DC]">
                      {money(spent)} / {money(budget.budget)}
                    </span>
                  </div>

                  <ProgressBar
                    value={utilization}
                    color={utilization > 100 ? "#F87171" : accent}
                  />

                  <p className="text-xs text-[#91ACC5]">
                    {utilization.toFixed(1)}% utilized
                  </p>
                </div>
              );
            })}
          </div>
        </Panel>
      </div>

      <Panel title="Accounts Payable and Receivable">
        <div className="grid gap-4 lg:grid-cols-3">
          {obligations.map((item) => (
            <div key={item.name} className="rounded-xl border border-[#315574] bg-[#08182B] p-5">
              <StatusBadge tone={item.type === "Receivable" ? "success" : "warning"}>
                {item.type}
              </StatusBadge>

              <p className="mt-4 text-sm text-[#A7C4DC]">{item.name}</p>

              <p className="mt-2 text-2xl font-bold">{money(item.amount)}</p>
            </div>
          ))}
        </div>
      </Panel>

      <Panel
        title="Transaction Activity"
        actions={
          <div className="flex flex-wrap gap-3">
            <select className={inputClass} value={filter} onChange={(event) => setFilter(event.target.value)}>
              <option>All</option>
              <option>Income</option>
              <option>Expense</option>
            </select>

            <SearchInput
              placeholder="Search transactions..."
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
        }
      >
        <DataTable
          columns={columns}
          rows={transactions.filter((item) =>
            (filter === "All" || item.type === filter) &&
            `${item.description} ${item.category}`.toLowerCase().includes(query.toLowerCase())
          )}
          rowKey={(item) => item.id}
        />
      </Panel>
    </ModulePage>
  );
}