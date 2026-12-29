/** Shape checks for bounded, plain registry and routing metadata. No authentication. */
export class AiRegistryError extends Error {
  readonly field: string;
  constructor(field: string) {
    super("Invalid AI registry or routing metadata: " + field);
    this.name = "AiRegistryError";
    this.field = field;
  }
}
export function invalid(field: string): never { throw new AiRegistryError(field); }
export function record(value: unknown, field: string, keys: readonly string[]): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) ||
      (Object.getPrototypeOf(value) !== Object.prototype && Object.getPrototypeOf(value) !== null)) invalid(field);
  const o = value as Record<string, unknown>;
  if (Reflect.ownKeys(o).length !== keys.length || keys.some(k => {
    const d = Object.getOwnPropertyDescriptor(o, k);
    return !d || !("value" in d) || !d.enumerable;
  })) invalid(field);
  return o;
}
export function boundedList(value: unknown, field: string, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max || Reflect.ownKeys(value).length !== value.length + 1) invalid(field);
  const copy: unknown[] = [];
  for (let i = 0; i < value.length; i++) {
    const d = Object.getOwnPropertyDescriptor(value, String(i));
    if (!d || !("value" in d) || !d.enumerable) invalid(field);
    copy.push(d.value);
  }
  return copy;
}
export function metadataKey(value: unknown, field: string): string {
  if (typeof value !== "string" || value.length > 128 || !/^[a-zA-Z0-9][a-zA-Z0-9._:/-]*$/.test(value)) invalid(field);
  return value;
}
export function uuid(value: unknown, field: string): string {
  if (typeof value !== "string" || !/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(value) ||
      value === "00000000-0000-0000-0000-000000000000") invalid(field);
  return value.toLowerCase();
}
export function integer(value: unknown, field: string, min: number, max: number): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < min || value > max) invalid(field);
  return value;
}
export function flag(value: unknown, field: string): boolean {
  if (typeof value !== "boolean") invalid(field);
  return value;
}
export function choice<T extends string>(value: unknown, values: readonly T[], field: string): T {
  if (typeof value !== "string" || !values.includes(value as T)) invalid(field);
  return value as T;
}
export function currency(value: unknown, field: string): string {
  if (typeof value !== "string" || !/^[A-Z]{3}$/.test(value)) invalid(field);
  return value;
}
export function version(value: unknown): 1 {
  if (value !== 1) invalid("version");
  return 1;
}
export function distinct<T>(values: readonly T[], identity: (value: T) => string, field: string): void {
  if (new Set(values.map(identity)).size !== values.length) invalid(field);
}
export function modelKey(providerId: string, modelId: string): string {
  // JSON tuple avoids delimiter collisions, even with colon and slash in IDs.
  return JSON.stringify([providerId, modelId]);
}
export function lexical(a: string, b: string): number { return a < b ? -1 : a > b ? 1 : 0; }
