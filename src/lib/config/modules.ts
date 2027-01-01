export type ModuleStatus =
  | "Foundation"
  | "Interactive preview"
  | "In development"
  | "Connected";

export type ModuleDefinition = {
  key: string;
  name: string;
  code: string;
  href: string;
  description: string;
  color: string;
  symbol: string;
  status: ModuleStatus;
};

// These remain operational subareas with their original identities and routes.
export const SUPPLY_CHAIN_SECTIONS: readonly ModuleDefinition[] = [
  {
    key: "inventory",
    name: "Inventory",
    code: "04",
    href: "/inventory",
    description: "Manage materials, stock, measurements and inventory movements.",
    color: "#F2B86B",
    symbol: "IN",
    status: "Connected",
  },
  {
    key: "suppliers",
    name: "Suppliers",
    code: "07",
    href: "/suppliers",
    description: "Manage supplier relationships, sourcing and purchasing.",
    color: "#E6D58A",
    symbol: "SU",
    status: "Connected",
  },
];

export const OPOSSUM_MODULES: readonly ModuleDefinition[] = [
  {
    key: "projects",
    name: "Projects",
    code: "01",
    href: "/projects",
    description: "Manage projects, tasks, milestones and business objectives.",
    color: "#60A5FA",
    symbol: "PR",
    status: "Foundation",
  },
  {
    key: "knowledge",
    name: "Knowledge",
    code: "02",
    href: "/knowledge",
    description: "Browse the woodworking industry foundation and manage shop procedures and reference information.",
    color: "#B49AFF",
    symbol: "KN",
    status: "Foundation",
  },
  {
    key: "estimate",
    name: "Estimates",
    code: "03",
    href: "/estimate",
    description: "Calculate project costs, labor, materials and profitability.",
    color: "#20A66A",
    symbol: "ES",
    status: "Connected",
  },
  {
    key: "supply-chain",
    name: "Supply Chain",
    code: "04",
    href: "/supply-chain",
    description: "Coordinate inventory, material availability, suppliers, purchasing and receiving.",
    color: "#F2B86B",
    symbol: "SC",
    status: "Connected",
  },
  {
    key: "maker",
    name: "Maker",
    code: "05",
    href: "/maker",
    description: "Coordinate fabrication, manufacturing and production workflows.",
    color: "#B8C6D9",
    symbol: "MK",
    status: "Connected",
  },
  {
    key: "market",
    name: "Market",
    code: "06",
    href: "/market",
    description: "Manage customers, contacts, sales opportunities and follow-ups.",
    color: "#00D8E8",
    symbol: "MA",
    status: "Connected",
  },

  {
    key: "finance",
    name: "Finance",
    code: "08",
    href: "/finance",
    description: "Operational financial visibility, project values, purchasing commitments and financial intelligence.",
    color: "#10B981",
    symbol: "FI",
    status: "In development",
  },
  {
    key: "people",
    name: "People",
    code: "09",
    href: "/people",
    description: "Workforce management, scheduling, skills, training and resource allocation.",
    color: "#E87979",
    symbol: "PE",
    status: "Interactive preview",
  },
  {
    key: "engineering",
    name: "Engineering",
    code: "10",
    href: "/engineering",
    description: "Manage design work, production routing and engineering documentation.",
    color: "#7DD3FC",
    symbol: "EN",
    status: "Foundation",
  },
];

// Intelligence is a navigation layer, not a numbered business-record module.
export const INTELLIGENCE_MODULE = {
  key: "intelligence",
  name: "Intelligence",
  href: "/intelligence",
  description: "AI orchestration across your OPSM workspace.",
  color: "#C1CBD6",
  symbol: "AI",
  status: "Foundation",
  shortcut: "i",
} as const;

export function getModuleDefinition(
  key: string
): ModuleDefinition {

  const moduleDefinition = [...OPOSSUM_MODULES, ...SUPPLY_CHAIN_SECTIONS].find(
    (item) => item.key === key
  );

  if (!moduleDefinition) {
    throw new Error(`Unknown OPSM module: ${key}`);
  }

  return moduleDefinition;
}

export function isModulePath(pathname: string, href: string): boolean {
  return pathname === href || (href !== "/" && pathname.startsWith(href + "/"));
}

export function supplyChainSectionForPath(pathname: string): ModuleDefinition | undefined {
  return SUPPLY_CHAIN_SECTIONS.find(section => isModulePath(pathname, section.href));
}

export function topLevelModuleForPath(pathname: string): ModuleDefinition | undefined {
  if (supplyChainSectionForPath(pathname)) return getModuleDefinition("supply-chain");
  return OPOSSUM_MODULES.find(module => isModulePath(pathname, module.href));
}

export function isIntelligencePath(pathname: string): boolean {
  return isModulePath(pathname, INTELLIGENCE_MODULE.href);
}

// For navigation, accent and return history only. Business registries stay unchanged.
export function navigationModuleForPath(pathname: string): ModuleDefinition | typeof INTELLIGENCE_MODULE | undefined {
  return isIntelligencePath(pathname) ? INTELLIGENCE_MODULE : topLevelModuleForPath(pathname);
}

// Resolve only a second, unmodified key after the existing G prefix has been armed.
// The caller retains the editable-element, modal, dirty-form and modifier guards.
export function moduleSequenceAction(code: string, key: string): string {
  if (/^(Digit|Numpad)[0-9]$/.test(code)) return code.slice(-1);
  if (/^[0-9]$/.test(key)) return key;
  if (code === "KeyI" || key === "i" || key === "I") return INTELLIGENCE_MODULE.shortcut;
  return "";
}

// Shared presentation order for Core and its numeric shortcuts. Module codes and routes remain stable.
export const CORE_MODULE_ORDER: readonly string[] = ["market", "estimate", "supply-chain", "projects", "engineering", "maker", "people", "finance", "knowledge"];

export function moduleShortcut(module: ModuleDefinition): number {
  const index = CORE_MODULE_ORDER.indexOf(module.key);
  return index === -1 ? Number(module.code) : index + 1;
}
