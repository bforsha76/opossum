import { AI_CAPABILITIES } from "../contracts/core";
import type { AiModelDescriptor, AiProviderDescriptor } from "../contracts/core";
import { parseAiModelDescriptor, parseAiProviderDescriptor } from "../contracts/validation";
import { boundedList, distinct, integer, invalid, lexical, metadataKey, modelKey, record, version } from "./metadata";

export interface AiRegistryModel {
  readonly descriptor: AiModelDescriptor;
  /** Optional configured estimate in milliseconds; neither a measurement nor a deadline guarantee. */
  readonly estimatedLatencyMs: number | null;
}
export interface AiRegistry {
  readonly version: 1;
  readonly registryVersion: string;
  readonly providers: readonly AiProviderDescriptor[];
  readonly models: readonly AiRegistryModel[];
  readonly getProvider: (providerId: string) => AiProviderDescriptor | undefined;
  readonly getModel: (providerId: string, modelId: string) => AiRegistryModel | undefined;
}
const registries = new WeakSet<AiRegistry>();

function frozenProvider(value: unknown): AiProviderDescriptor {
  const raw = record(value, "provider", ["providerId", "configuration", "capabilities", "modelIds"]);
  const p = parseAiProviderDescriptor({ ...raw, capabilities: boundedList(raw.capabilities, "capabilities", AI_CAPABILITIES.length),
    modelIds: boundedList(raw.modelIds, "modelIds", 100) });
  return Object.freeze({ ...p, capabilities: Object.freeze([...p.capabilities]), modelIds: Object.freeze([...p.modelIds]) });
}
function frozenModel(value: unknown): AiRegistryModel {
  const o = record(value, "registry.model", ["descriptor", "estimatedLatencyMs"]);
  const raw = record(o.descriptor, "model descriptor", ["providerId", "modelId", "availability", "capabilities", "contextTokenLimit", "outputTokenLimit", "price"]);
  const m = parseAiModelDescriptor({ ...raw, capabilities: boundedList(raw.capabilities, "capabilities", AI_CAPABILITIES.length) });
  const descriptor = Object.freeze({ ...m, capabilities: Object.freeze([...m.capabilities]), price: Object.freeze({ ...m.price }) });
  return Object.freeze({ descriptor, estimatedLatencyMs: o.estimatedLatencyMs === null ? null :
    integer(o.estimatedLatencyMs, "estimatedLatencyMs", 1, 3600000) });
}

/** Build an immutable, validated snapshot from trusted server configuration metadata.
 * There is no adapter, credentials, endpoint, network call, or active global provider configuration.
 */
export function createAiRegistry(value: unknown): AiRegistry {
  const o = record(value, "registry", ["version", "registryVersion", "providers", "models"]);
  const registryVersion = metadataKey(o.registryVersion, "registryVersion");
  version(o.version);
  const providers = boundedList(o.providers, "providers", 50).map(frozenProvider);
  const models = boundedList(o.models, "models", 500).map(frozenModel);
  distinct(providers, p => p.providerId, "providerId");
  distinct(models, m => modelKey(m.descriptor.providerId, m.descriptor.modelId), "model identity");
  const providerMap = new Map(providers.map(p => [p.providerId, p]));
  const modelMap = new Map(models.map(m => [modelKey(m.descriptor.providerId, m.descriptor.modelId), m]));
  for (const { descriptor: m } of models) {
    const p = providerMap.get(m.providerId);
    if (!p || !p.modelIds.includes(m.modelId) || !m.capabilities.every(c => p.capabilities.includes(c))) {
      invalid("model provider membership or capabilities");
    }
  }
  for (const p of providers) {
    for (const id of p.modelIds) {
      if (!modelMap.has(modelKey(p.providerId, id))) invalid("provider model reference");
    }
  }
  const snapshot: AiRegistry = Object.freeze({
    version: 1, registryVersion,
    providers: Object.freeze(providers.sort((a,b) => lexical(a.providerId,b.providerId))),
    models: Object.freeze(models.sort((a,b) => lexical(a.descriptor.providerId,b.descriptor.providerId) || lexical(a.descriptor.modelId,b.descriptor.modelId))),
    getProvider: (id: string) => providerMap.get(id),
    getModel: (providerId: string, modelId: string) => modelMap.get(modelKey(providerId,modelId)),
  });
  registries.add(snapshot);
  return snapshot;
}

/** Refuse unvalidated registry objects. This is not an application authentication check. */
export function assertAiRegistry(registry: AiRegistry): void {
  if (!registries.has(registry)) invalid("registry snapshot");
}
