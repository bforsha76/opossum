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
    color: "#E47B72",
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
    description: "Financial management, cash flow, budgets, profitability and financial intelligence.",
    color: "#B8C6D9",
    symbol: "FI",
    status: "Interactive preview",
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

// Preserve existing numeric shortcuts except 4 now opens Supply Chain;
// 7 (previously Suppliers) is reassigned to Engineering.
export function moduleShortcut(module: ModuleDefinition): number {
  return module.key === "engineering" ? 7 : Number(module.code);
}
