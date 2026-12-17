import type { PluginBrowserBbSdk } from "@get-bb/plugin-sdk";
import type { Execution, PresetName } from "./launcher.ts";

type Providers = PluginBrowserBbSdk["providers"];
type Route = { environmentId: string; hostId?: never; projectId?: never } |
  { environmentId?: never; hostId?: string; projectId?: string };
export type Model = {
  model: string; displayName: string; isDefault: boolean; defaultReasoningEffort: string;
  supportedReasoningEfforts: readonly { reasoningEffort: string }[];
};
export type Catalog = { providerId: string; models: readonly Model[] }[];
export type Preset = { name: PresetName; execution: Execution; saved: boolean };

export async function readCatalog(providers: Providers, route: Route, signal?: AbortSignal): Promise<Catalog> {
  const host = route.environmentId ? { environmentId: route.environmentId } : { hostId: route.hostId };
  const available = (await providers.list({ ...host, signal })).filter(p => p.available);
  return Promise.all(available.map(async ({ id: providerId }) => {
    const result = await providers.models({ ...route, providerId, signal }).catch(() => null);
    return { providerId, models: result && !result.modelLoadError ? result.models : [] };
  }));
}

const tokenPattern = /^[a-z0-9][a-z0-9._/-]{0,127}$/;
function family(model: Model) {
  const parts = model.displayName.toLowerCase().split(/[^a-z0-9]+/).filter(part =>
    part && !/^(?:v?\d+|gpt|claude)$/.test(part));
  return parts.join("-");
}

export function resolveFamily(models: readonly Model[], alias: string) {
  const exact = models.find(m => m.model.toLowerCase() === alias);
  const candidates = models.filter(m => family(m) === alias);
  return exact ?? candidates.find(m => m.isDefault) ?? candidates[0];
}

export function aliasesFor(catalog: Catalog) {
  const owners = new Map<string, string | null>();
  for (const { providerId, models } of catalog) {
    for (const model of models) {
      for (const alias of [model.model.toLowerCase(), family(model)]) {
        if (!tokenPattern.test(alias)) continue;
        const previous = owners.get(alias);
        owners.set(alias, previous === undefined || previous === providerId ? providerId : null);
      }
    }
  }
  return new Map([...owners].filter((item): item is [string, string] => item[1] !== null));
}

export function mentionedAliases(draft: string, modelAliases: readonly string[]) {
  const available = new Set(modelAliases);
  const words = draft.toLowerCase().match(/[a-z0-9]+(?:[._/-][a-z0-9]+)*/g) ?? [];
  return [...new Set(words.filter(word => available.has(word)))];
}

export function supports(model: Model, effort?: string) {
  return model.defaultReasoningEffort === effort || model.supportedReasoningEfforts.some(e => e.reasoningEffort === effort);
}

export function resolvePreset(preset: Preset, catalog: Catalog, currentProvider?: string): Execution | undefined {
  const { execution } = preset;
  const preferred = catalog.find(p => p.providerId === execution.providerId && p.models.length);
  if (preset.saved) {
    const model = preferred?.models.find(m => m.model === execution.model);
    return model && supports(model, execution.reasoningLevel) ? execution : undefined;
  }
  const provider = preferred ?? catalog.find(p => p.providerId === currentProvider && p.models.length)
    ?? catalog.find(p => p.models.length);
  if (!provider) return;
  const model = resolveFamily(provider.models, preset.name === "Investigate" ? "astra" : "sol")
    ?? provider.models.find(m => m.isDefault) ?? provider.models[0];
  return { providerId: provider.providerId, model: model.model,
    reasoningLevel: supports(model, execution.reasoningLevel) ? execution.reasoningLevel : model.defaultReasoningEffort };
}
