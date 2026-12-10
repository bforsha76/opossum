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
  ProgressBar,
  DemoBanner,
  SearchInput,
  type TableColumn,
} from "@/components/ui/OpossumUI";

import { getModuleDefinition } from "@/lib/config/modules";

const definition = getModuleDefinition("market");

const stages = [
  "Lead",
  "Qualified",
  "Proposal",
  "Negotiation",
  "Won",
] as const;

const probabilities = [10, 30, 60, 80, 100];

type Opportunity = {
  id: string;
  customer: string;
  project: string;
  amount: number;
  stage: number;
};

const initialOpportunities: Opportunity[] = [
  { id: "1", customer: "Commercial Client A", project: "Conference Room Furniture", amount: 12500, stage: 3 },
  { id: "2", customer: "Residential Client B", project: "Custom Dining Table", amount: 4800, stage: 2 },
  { id: "3", customer: "Design Studio C", project: "Architectural Wall Panels", amount: 8600, stage: 1 },
  { id: "4", customer: "Retail Partner D", project: "Decorative Product Collection", amount: 3200, stage: 0 },
  { id: "5", customer: "Residential Client E", project: "Hardwood Console", amount: 2400, stage: 4 },
];

const campaigns = [
  { name: "Sacred Geometry Collection", channel: "Social Media", budget: 750, spent: 240 },
  { name: "Custom Furniture Showcase", channel: "Digital Marketing", budget: 1000, spent: 380 },
  { name: "Architect and Designer Outreach", channel: "Direct Outreach", budget: 500, spent: 125 },
];

function money(value: number) {
  return value.toLocaleString("en-US", { style: "currency", currency: "USD" });
}

export default function MarketPage() {
  const [opportunities, setOpportunities] = useState(initialOpportunities);
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<number | null>(null);
  const [creating, setCreating] = useState(false);
  const [customer, setCustomer] = useState("");
  const [project, setProject] = useState("");
  const [amount, setAmount] = useState("");

  const open = opportunities.filter((item) => item.stage < 4);
  const won = opportunities.filter((item) => item.stage === 4);

  const pipeline = open.reduce((sum, item) => sum + item.amount, 0);

  const weighted = open.reduce(
    (sum, item) => sum + item.amount * probabilities[item.stage] / 100,
    0
  );

  const columns: TableColumn<Opportunity>[] = [
    { key: "customer", label: "Customer", render: (item) => item.customer },
    { key: "project", label: "Opportunity", render: (item) => item.project },
    { key: "amount", label: "Value", align: "right", render: (item) => money(item.amount) },
    { key: "stage", label: "Stage", render: (item) => <StatusBadge tone={item.stage === 4 ? "success" : "info"}>{stages[item.stage]}</StatusBadge> },
    { key: "probability", label: "Probability", render: (item) => `${probabilities[item.stage]}%` },
    {
      key: "actions",
      label: "Actions",
      render: (item) => (
        <ActionButton
          disabled={item.stage === 4}
          onClick={() => setOpportunities((current) => current.map((row) =>
            row.id === item.id
              ? { ...row, stage: Math.min(4, row.stage + 1) }
              : row
          ))}
        >
          {item.stage === 4 ? "Won" : "Advance"}
        </ActionButton>
      ),
    },
  ];

  return (
    <ModulePage>
      <ModuleHeader module={definition} actions={<ActionButton variant="primary" onClick={() => setCreating(!creating)}>+ New Opportunity</ActionButton>} />

      <DemoBanner description="All customer, campaign and financial figures on this page are illustrative demonstration data, not actual Fibonatree sales or revenue." />

      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricCard label="Open Sales Pipeline" value={money(pipeline)} color="#00D8E8" />
        <MetricCard label="Weighted Pipeline" value={money(weighted)} detail="Based on illustrative stage probabilities" color="#60A5FA" />
        <MetricCard label="Won Opportunity Value" value={money(won.reduce((sum, item) => sum + item.amount, 0))} detail="Not recognized revenue" color="#F2B86B" />
        <MetricCard label="Open Opportunities" value={open.length} color="#B49AFF" />
      </div>

      {creating && (
        <Panel title="New Sales Opportunity">
          <form className="grid items-end gap-3 md:grid-cols-4" onSubmit={(event) => {
            event.preventDefault();
            const value = Number(amount);
            if (!customer.trim() || !project.trim() || !Number.isFinite(value) || value <= 0 || value > 1000000000) return;
            setOpportunities((current) => [...current, {
              id: crypto.randomUUID(),
              customer: customer.trim(),
              project: project.trim(),
              amount: value,
              stage: 0,
            }]);
            setCustomer("");
            setProject("");
            setAmount("");
            setCreating(false);
          }}>
            {[
              ["Customer", customer, setCustomer],
              ["Opportunity", project, setProject],
              ["Estimated Value ($)", amount, setAmount],
            ].map(([label, value, setter], index) => (
              <label key={String(label)} className="space-y-2 text-xs text-[#A7C4DC]">
                <span>{String(label)}</span>
                <input
                  required
                  type={index === 2 ? "number" : "text"}
                  min={index === 2 ? "0.01" : undefined}
                  step={index === 2 ? "0.01" : undefined}
                  className="w-full rounded-lg border border-[#315574] bg-[#08182B] px-3 py-2.5 text-sm"
                  value={String(value)}
                  onChange={(event) => (setter as (value: string) => void)(event.target.value)}
                />
              </label>
            ))}
            <ActionButton type="submit" variant="primary">Create Opportunity</ActionButton>
          </form>
        </Panel>
      )}

      <Panel title="Sales Pipeline" description="Select a stage to explore matching opportunities." actions={<ActionButton onClick={() => setFilter(null)}>All Stages</ActionButton>}>
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
          {stages.map((stage, index) => {
            const matching = opportunities.filter((item) => item.stage === index);

            return (
              <button
                type="button"
                key={stage}
                aria-pressed={filter === index}
                onClick={() => setFilter(filter === index ? null : index)}
                className={`rounded-xl border p-4 text-left transition ${filter === index ? "border-[#00D8E8] bg-[#00D8E8]/10" : "border-[#315574] bg-[#08182B] hover:border-[#00D8E8]"}`}
              >
                <p className="text-sm font-semibold">{stage}</p>
                <p className="mt-4 text-2xl font-bold text-[#00D8E8]">{money(matching.reduce((sum, item) => sum + item.amount, 0))}</p>
                <p className="mt-2 text-xs text-[#91ACC5]">{matching.length} opportunities</p>
                <div className="mt-4">
                  <ProgressBar value={probabilities[index]} label="Probability" color="#00D8E8" />
                </div>
              </button>
            );
          })}
        </div>
      </Panel>

      <Panel title="Opportunity Management" actions={<div className="w-64 max-w-full"><SearchInput value={query} onChange={(event) => setQuery(event.target.value)} /></div>}>
        <DataTable
          columns={columns}
          rows={opportunities.filter((item) =>
            `${item.customer} ${item.project}`.toLowerCase().includes(query.toLowerCase()) &&
            (filter === null || item.stage === filter)
          )}
          rowKey={(item) => item.id}
        />
      </Panel>

      <Panel title="Marketing Campaigns" description="Illustrative campaign budget monitoring.">
        <div className="grid gap-4 lg:grid-cols-3">
          {campaigns.map((campaign) => (
            <div key={campaign.name} className="rounded-xl border border-[#315574] bg-[#08182B] p-5">
              <StatusBadge tone="info">Demo campaign</StatusBadge>
              <h3 className="mt-4 font-semibold">{campaign.name}</h3>
              <p className="mt-2 text-xs text-[#91ACC5]">{campaign.channel}</p>
              <p className="mt-5 text-sm">{money(campaign.spent)} / {money(campaign.budget)}</p>
              <div className="mt-4">
                <ProgressBar label="Budget Utilization" value={campaign.spent / campaign.budget * 100} color="#00D8E8" />
              </div>
            </div>
          ))}
        </div>
      </Panel>
    </ModulePage>
  );
}