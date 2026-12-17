import { describeHardwoodMaterial, readHardwoodDescription } from "./register/hardwood";

type StarterMaterial = {
  name: string;
  sku: string;
  category: "Lumber" | "Sheet Goods" | "Hardware";
  unit: "board ft" | "sheet" | "each" | "pair" | "set";
  hardwood: ReturnType<typeof readHardwoodDescription>;
};

function hardwood(description: string): StarterMaterial {
  const specs = readHardwoodDescription(description);
  const material = describeHardwoodMaterial(specs);
  if (!material) throw new Error(`Invalid starter hardwood: ${description}`);
  return { name: material.name, sku: material.sku, category: "Lumber", unit: "board ft", hardwood: specs };
}

function sheets(name: string, sku: string): StarterMaterial {
  return { name, sku, category: "Sheet Goods", unit: "sheet", hardwood: null };
}

function hardware(name: string, sku: string, unit: "each" | "pair" | "set"): StarterMaterial {
  return { name, sku, category: "Hardware", unit, hardwood: null };
}

export type { StarterMaterial };

export const starterCategories = [
  { name: "Hardwood", materials: [
    hardwood("4/4 ALDER PS FAS"),
    hardwood("4/4 ASH PS FAS"),
    hardwood("4/4 CHERRY PS FAS"),
    hardwood("4/4 MAPLE PS FAS"),
    hardwood("4/4 MAPLE QS FAS"),
    hardwood("4/4 POPLAR PS FAS"),
    hardwood("4/4 RED OAK PS FAS"),
    hardwood("4/4 WALNUT PS FAS"),
    hardwood("4/4 WHITE OAK PS FAS"),
    hardwood("4/4 WHITE OAK QS FAS"),
    hardwood("4/4 WHITE OAK RS FAS"),
    hardwood("8/4 MAPLE PS FAS"),
    hardwood("8/4 WALNUT PS FAS"),
    hardwood("8/4 WHITE OAK PS FAS"),
  ] },
  { name: "Sheet Goods", materials: [
    sheets('3/4" white melamine particleboard', "SG-MEL-WHT-075"),
    sheets('3/4" shop plywood', "SG-PLY-SHOP-075"),
    sheets("18 mm Baltic birch plywood", "SG-PLY-BB-18MM"),
    sheets("12 mm Baltic birch plywood", "SG-PLY-BB-12MM"),
    sheets('3/4" MDF', "SG-MDF-075"),
    sheets('1/2" MDF', "SG-MDF-050"),
    sheets('3/4" maple veneer plywood', "SG-PLY-MAP-075"),
  ] },
  { name: "Hardware", materials: [
    hardware("35 mm concealed hinge, full overlay", "HDW-HNG-35-FULL", "each"),
    hardware("35 mm concealed hinge, inset", "HDW-HNG-35-INSET", "each"),
    hardware('18" side-mount drawer slides', "HDW-SLD-SIDE-18", "pair"),
    hardware('22" side-mount drawer slides', "HDW-SLD-SIDE-22", "pair"),
    hardware('18" undermount drawer slides', "HDW-SLD-UNDER-18", "pair"),
    hardware('21" undermount drawer slides', "HDW-SLD-UNDER-21", "pair"),
    hardware("5 mm shelf pin", "HDW-PIN-5MM", "each"),
    hardware('#8 × 1-1/4" wood screw', "HDW-SCR-8-125", "each"),
  ] },
];
