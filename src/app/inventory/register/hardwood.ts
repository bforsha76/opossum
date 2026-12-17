export const hardwoodThicknesses = ["4/4", "5/4", "6/4", "8/4", "10/4", "12/4"] as const;

export const hardwoodGrades = [
  { code: "FAS", label: "FAS" },
  { code: "FAS1", label: "FAS/1" },
  { code: "SEL", label: "Selects" },
  { code: "1C", label: "No. 1 Common" },
  { code: "2C", label: "No. 2 Common" },
] as const;

export const hardwoodCuts = [
  { code: "P", label: "Plain sawn", short: "PS" },
  { code: "Q", label: "Quarter sawn", short: "QS" },
  { code: "R", label: "Rift sawn", short: "RS" },
  { code: "L", label: "Live sawn (slab)", short: "LIVE SAWN" },
] as const;

export const hardwoodSpecies = [
  ["ALD", "Alder"],
  ["ASH", "Ash"],
  ["ASP", "Aspen"],
  ["BEE", "Beech"],
  ["BIR", "Birch"],
  ["BWT", "Black Walnut"],
  ["BUT", "Butternut"],
  ["CEL", "Cedar Elm"],
  ["CHE", "Cherry"],
  ["CHT", "Chestnut"],
  ["COT", "Cottonwood"],
  ["ELM", "Elm"],
  ["GUM", "Gum"],
  ["HAC", "Hackberry"],
  ["HMP", "Hard Maple"],
  ["HIC", "Hickory"],
  ["HLO", "Honey Locust"],
  ["IPE", "Ipe"],
  ["JAT", "Jatoba"],
  ["KAM", "Khaya (African Mahogany)"],
  ["KOA", "Koa"],
  ["MAH", "Mahogany"],
  ["MAP", "Maple"],
  ["MER", "Meranti"],
  ["MES", "Mesquite"],
  ["OAK", "Oak"],
  ["PEC", "Pecan"],
  ["PER", "Peruvian Walnut"],
  ["POPL", "Poplar"],
  ["PUR", "Purpleheart"],
  ["ROK", "Red Oak"],
  ["SAP", "Sapele"],
  ["SMP", "Soft Maple"],
  ["SYC", "Sycamore"],
  ["TEK", "Teak"],
  ["WAL", "Walnut"],
  ["WOK", "White Oak"],
  ["YBI", "Yellow Birch"],
  ["ZEB", "Zebrawood"],
] as const;

export const hardwoodLocations = ["A", "B", "C", "D"].map(letter => ({
  letter,
  code: `LOCATION-${letter}`,
  name: `Location ${letter}`,
}));

export function hardwoodStockLocation(code: string | undefined) {
  return hardwoodLocations.find(location => location.code === code?.toUpperCase());
}

export function describeHardwoodMaterial(input: unknown, nameOverride = "") {
  if (!input || typeof input !== "object") return null;
  const fields = input as Record<string, unknown>;
  const thickness = hardwoodThicknesses.find(value => value === fields.thickness);
  const grade = hardwoodGrades.find(value => value.code === fields.grade);
  const cut = hardwoodCuts.find(value => value.code === fields.cut);
  let species = hardwoodSpecies.find(([code]) => code === fields.species);
  let speciesName: string;
  let speciesCode: string;
  if (fields.species === "other" && typeof fields.customSpecies === "string") {
    speciesName = fields.customSpecies.trim().replace(/\s+/g, " ");
    if (!speciesName || speciesName.length > 80) return null;
    species = hardwoodSpecies.find(([, label]) => label.toUpperCase() === speciesName.toUpperCase());
    const code = speciesName.normalize("NFKD").toUpperCase().replace(/[^A-Z0-9]/g, "");
    if (!code || code.length > 55) return null;
    speciesCode = species?.[0] ?? `X${code}`;
    speciesName = species?.[1] ?? speciesName;
  } else if (species) {
    [speciesCode, speciesName] = species;
  } else {
    return null;
  }
  if (!thickness || !grade || !cut) return null;
  const description = `${thickness} ${speciesName.toUpperCase()} ${cut.short} ${grade.label.toUpperCase()}`;
  return {
    description,
    name: nameOverride.trim() || description,
    sku: `HW${thickness.replace("/", "")}${speciesCode}.${cut.code}.${grade.code}`,
  };
}

export function describeHardwood(input: unknown, locationCode: string | undefined, nameOverride = "") {
  const material = describeHardwoodMaterial(input, nameOverride);
  const location = hardwoodStockLocation(locationCode);
  return material && location ? { ...material, sku: `${material.sku}.${location.letter}` } : null;
}

export function readHardwoodDescription(description: string) {
  const normalized = description.trim().replace(/\s+/g, " ").toUpperCase();
  const separator = normalized.indexOf(" ");
  const thickness = hardwoodThicknesses.find(value => value === normalized.slice(0, separator));
  const grade = hardwoodGrades.find(value => normalized.endsWith(` ${value.label.toUpperCase()}`));
  if (!thickness || !grade) return null;

  const speciesAndCut = normalized.slice(separator + 1, -(grade.label.length + 1));
  const cut = hardwoodCuts.find(value => speciesAndCut.endsWith(` ${value.short}`));
  if (!cut) return null;

  const speciesName = speciesAndCut.slice(0, -(cut.short.length + 1));
  const species = hardwoodSpecies.find(([, label]) => label.toUpperCase() === speciesName);
  if (!species) return null;

  return { thickness, grade: grade.code, cut: cut.code, species: species[0], customSpecies: "" };
}
