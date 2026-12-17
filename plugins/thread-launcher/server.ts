import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { defaults, matches, presetNames, type Execution } from "./launcher";

import { createHistoryReader, usualSetups } from "./history";
import { decisionSchema, suggestSetup } from "./decisions";

const name = z.enum(presetNames);
const field = z.string().min(1).max(256);
const execution = z.object({ providerId: field, model: field, reasoningLevel: field });
const preset = z.object({ name, execution });

export const contract = defineRpcContract({
  suggest: { input: z.object({ draft: z.string().trim().min(1).max(60000), projectId: field, modelAliases: z.array(field).max(255).optional() }), output: decisionSchema },
  history: { input: z.object({ projectId: field }), output: z.array(execution.extend({ count: z.number() })) },
  presets: { input: z.null(), output: z.array(preset.extend({ saved: z.boolean() })) },
  save: { input: preset, output: z.null() },
});

export default function plugin(bb: BbPluginApi) {
  const settings = bb.settings.define({
    jevKey: { type: "string", label: "TypeSafe API key", secret: true },
  });
  const readHistory = createHistoryReader(bb);
  bb.rpc.register(contract, {
    history: async ({ projectId }) => usualSetups(await readHistory(projectId)),
    suggest: async ({ draft, projectId, modelAliases }) => {
      const key = (await settings.get()).jevKey || process.env.TYPESAFE_API_KEY;
      if (!key) throw new Error("Add a TypeSafe API key in Settings → Installed plugins → Thread Launcher.");
      const projects = await bb.sdk.projects.list({ includePersonal: true });
      return suggestSetup(draft, projects, projectId, key, modelAliases ?? []);
    },
    presets: () => Promise.all(presetNames.map(async name => {
      const stored = await bb.storage.kv.get<Execution & { saved?: boolean }>(name);
      return { name, execution: stored ?? defaults[name],
        saved: !!stored && (stored.saved === true || !matches(stored, defaults[name])) };
    })),
    save: async ({ name, execution }) => {
      await bb.storage.kv.set(name, { ...execution, saved: true });
      bb.realtime.publish("presets-changed", { name });
      return null;
    },
  });
}
