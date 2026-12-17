export type EstimateJobDetails = {
  projectTitle: string;
  customerName: string;
  customerAddress: string;
};

export const emptyEstimateJobDetails: EstimateJobDetails = {
  projectTitle: "",
  customerName: "",
  customerAddress: "",
};

export function parseEstimateJobDetails(value: unknown): EstimateJobDetails | undefined {
  if (value === undefined) return undefined;
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Invalid project or customer details.");

  const details = value as Record<string, unknown>;
  function field(key: keyof EstimateJobDetails, label: string, max: number) {
    const input = details[key];
    if (input === undefined) return "";
    if (typeof input !== "string" || input.trim().length > max || input.includes("\0")) {
      throw new Error(`${label} must be at most ${max} characters.`);
    }
    return input.trim();
  }

  return {
    projectTitle: field("projectTitle", "Project title", 200),
    customerName: field("customerName", "Customer name", 200),
    customerAddress: field("customerAddress", "Customer address", 1000),
  };
}

export function estimateAwardProjectReference(projectTitle: string, estimateReference: string | null) {
  const sequence = /^EST-(\d{1,19})$/.exec(estimateReference ?? "")?.[1];
  if (!sequence) return null;
  const prefix = "PRJ-";
  const suffix = `-${sequence}`;
  const slug = projectTitle.normalize("NFKD").replace(/\p{Mark}/gu, "").toUpperCase()
    .replace(/[^A-Z0-9]+/g, "-").replace(/^-+|-+$/g, "")
    .slice(0, 30 - prefix.length - suffix.length).replace(/-+$/g, "");
  return `${prefix}${slug || "JOB"}${suffix}`;
}
