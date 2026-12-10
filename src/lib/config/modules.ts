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
    description: "Organize business knowledge, procedures and reference information.",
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
    status: "Interactive preview",
  },
  {
    key: "inventory",
    name: "Inventory",
    code: "04",
    href: "/inventory",
    description: "Manage materials, stock, measurements and inventory movements.",
    color: "#F2B86B",
    symbol: "IN",
    status: "Interactive preview",
  },
  {
    key: "maker",
    name: "Maker",
    code: "05",
    href: "/maker",
    description: "Coordinate fabrication, manufacturing and production workflows.",
    color: "#F38FA5",
    symbol: "MK",
    status: "Interactive preview",
  },
  {
    key: "market",
    name: "Market",
    code: "06",
    href: "/market",
    description: "Manage sales, customers, campaigns and market opportunities.",
    color: "#00D8E8",
    symbol: "MA",
    status: "Interactive preview",
  },
  {
    key: "suppliers",
    name: "Suppliers",
    code: "07",
    href: "/suppliers",
    description: "Manage supplier relationships, sourcing and purchasing.",
    color: "#E6D58A",
    symbol: "SU",
    status: "Interactive preview",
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
];

export function getModuleDefinition(
  key: string
): ModuleDefinition {

  const moduleDefinition = OPOSSUM_MODULES.find(
    (item) => item.key === key
  );

  if (!moduleDefinition) {
    throw new Error(`Unknown OPOSSUM module: ${key}`);
  }

  return moduleDefinition;
}