/** This projection is evidence, never an execution capability. No customer data. */
export const OPERATIONAL_READINESS = Object.freeze({
  version: 1,
  mode: "primary_read_only",
  migrationBaseline: "088",
  authorizedWorkspace: true,
  persistenceSchemaVerified: true,
  runtimeAuthorization: "not_installed",
  worker: "disabled",
  providerDispatch: "disabled",
  approvals: "disabled",
  accounting: "schema_only",
  productionActivation: false,
} as const);

export type OperationalReadiness = typeof OPERATIONAL_READINESS;

export function isOperationalReadiness(value: unknown): value is OperationalReadiness {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  return Object.keys(v).length === Object.keys(OPERATIONAL_READINESS).length &&
    Object.entries(OPERATIONAL_READINESS).every(([k, expected]) => Object.hasOwn(v, k) && v[k] === expected);
}
