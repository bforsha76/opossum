// Presentation-only navigation. These descriptors do not grant access or activate AI features.
export const INTELLIGENCE_SECTIONS = [
  {
    id: "command", label: "Command Center", title: "AI Command Center",
    group: "workspace", status: "Integrated",
    description: "Conversational AI workspace and suggested prompts.",
    detail: "Use the existing conversation preview and industry foundation references. Conversations are simulated, not live model responses.",
  },
  {
    id: "evidence", label: "Evidence & Context", title: "Evidence & Context",
    group: "workspace", status: "Integrated",
    description: "Review authorized references and selected workspace records.",
    detail: "Review workspace context and, where enabled, the isolated evidence preview under its existing feature and record-level access gates.",
  },
  {
    id: "briefs", label: "Priority Briefs", title: "Priority Briefs",
    group: "workspace", status: "Integrated",
    description: "Prepare read-only project and task review briefs.",
    detail: "Use the existing priority brief workflow with its original scope, policy and runtime controls.",
  },
  {
    id: "operations", label: "Operations", title: "Operations Monitor",
    group: "workspace", status: "Integrated",
    description: "Review operational readiness and controlled execution.",
    detail: "Review existing live project and task metrics, rule-based insights, executive summary, readiness and pilot controls. A unified job monitor remains planned.",
  },
  {
    id: "approvals", label: "Approvals", title: "Approvals",
    group: "management", status: "Planned interface",
    description: "Review proposed actions and trace authorization decisions.",
    detail: "Existing qualified pilot approvals remain in their original workflows. A unified approval queue is not active in this shell.",
  },
  {
    id: "providers", label: "Providers", title: "Provider Management",
    group: "management", status: "Planned interface",
    description: "Inspect model configuration, routing and provider qualification.",
    detail: "Provider administration is not connected here. No credentials, provider calls or settings are exposed.",
  },
  {
    id: "workflows", label: "Workflows", title: "Workflow Automation",
    group: "management", status: "Planned interface",
    description: "Coordinate qualified workflows across OPSM business modules.",
    detail: "Existing workflow services are unchanged. Workflow creation and automation controls are not active in this shell.",
  },
  {
    id: "usage", label: "Usage & Costs", title: "Usage & Costs",
    group: "management", status: "Planned interface",
    description: "Review workspace consumption and cost accounting.",
    detail: "Metering services are unchanged. A qualified read interface must be connected before displaying live figures.",
  },
  {
    id: "evaluation", label: "Evaluation", title: "Model Evaluation",
    group: "management", status: "Planned interface",
    description: "Review reliability, evaluation results and qualification outcomes.",
    detail: "No current test result is inferred from source files. A verified evaluation register is planned.",
  },
  {
    id: "audit", label: "Audit & Governance", title: "Audit & Governance",
    group: "management", status: "Planned interface",
    description: "Review policy scope, access boundaries and decision history.",
    detail: "Existing server-side policies remain in force. Governance changes and audit retrieval are not exposed here.",
  },
] as const;

export type IntelligenceSection = (typeof INTELLIGENCE_SECTIONS)[number];
export type IntelligenceSectionId = IntelligenceSection["id"];
export type ActiveIntelligenceSectionId = Extract<IntelligenceSection, { status: "Integrated" }>["id"];

export function selectIntelligenceSection(value: string | string[] | undefined): IntelligenceSection {
  return (typeof value === "string" ? INTELLIGENCE_SECTIONS.find(section => section.id === value) : undefined)
    ?? INTELLIGENCE_SECTIONS[0];
}

/** Shared route construction for the protected workspace tabs and Core quick links. */
export function intelligenceSectionQuery(section: IntelligenceSectionId): string {
  return section === "command" ? "" : "?section=" + encodeURIComponent(section);
}
