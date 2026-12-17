import assert from "node:assert/strict";
import test from "node:test";
import { aliasesFor, mentionedAliases, readCatalog, resolveFamily, resolvePreset, type Model, type Preset } from "./catalog.ts";

function model(id: string, displayName: string, isDefault = false): Model {
  return { model: id, displayName, isDefault, supportedReasoningEfforts: [{ reasoningEffort: "high" }],
    defaultReasoningEffort: "medium" };
}
const old = model("gpt-6.2-sol", "GPT-6.2-Sol");
const next = model("gpt-7-sol", "GPT-7 Sol", true);
const nova = model("orbit/nova-v2", "Nova v2");
const preset: Preset = { name: "Build", saved: false,
  execution: { providerId: "codex", model: old.model, reasoningLevel: "medium" } };

test("discovers new providers and families, exact versions, removals and shared names", () => {
  const initial = [{ providerId: "codex", models: [old, next] }];
  assert.deepEqual(resolveFamily(initial[0].models, "sol"), next);
  assert.deepEqual(resolveFamily(initial[0].models, old.model), old);
  const revised = [{ providerId: "orbit", models: [nova] }];
  const aliases = aliasesFor(revised);
  assert.equal(aliases.get("nova"), "orbit");
  assert.equal(aliases.has("sol"), false);
  assert.deepEqual(mentionedAliases("using orbit/nova-v2, check nova-tools and Sol", [...aliases.keys()]), [nova.model]);
  const shared = aliasesFor([...revised, { providerId: "other", models: [model("other-nova", "Nova 3")] }]);
  assert.equal(shared.has("nova"), false);
  assert.equal(shared.get(nova.model), "orbit");
});

test("stock presets follow catalog changes, saved presets require their exact model and effort", () => {
  const catalog = [{ providerId: "codex", models: [old, next] }];
  assert.equal(resolvePreset(preset, catalog)?.model, next.model);
  assert.deepEqual(resolvePreset({ ...preset, saved: true }, catalog), preset.execution);
  const changed = [{ providerId: "orbit", models: [nova] }];
  assert.deepEqual(resolvePreset(preset, changed), { providerId: "orbit", model: nova.model, reasoningLevel: "medium" });
  assert.equal(resolvePreset({ ...preset, saved: true }, changed), undefined);
  assert.equal(resolvePreset({ ...preset, saved: true, execution: { ...preset.execution, reasoningLevel: "ultra" } }, catalog), undefined);
  assert.equal(resolvePreset(preset, []), undefined);
});

test("routes catalog reads to the selected host, drops disabled providers, isolates model load errors", async () => {
  const calls: unknown[] = [];
  const providers = {
    list: async (args: unknown) => { calls.push(args); return [
      { id: "off", available: false }, { id: "on", available: true }, { id: "broken", available: true }]; },
    models: async (args: { providerId: string }) => {
      calls.push(args);
      if (args.providerId === "broken") throw Error();
      return { models: [nova] };
    },
  };
  const catalog = await readCatalog(providers as unknown as Parameters<typeof readCatalog>[0], { hostId: "host", projectId: "proj" });
  assert.deepEqual(catalog, [{ providerId: "on", models: [nova] }, { providerId: "broken", models: [] }]);
  assert.deepEqual(calls, [{ hostId: "host", signal: undefined }, ...["on", "broken"].map(providerId =>
    ({ projectId: "proj", hostId: "host", providerId, signal: undefined }))]);
});
