import type { BbPluginApi } from "@get-bb/plugin-sdk";
import type { Execution } from "./launcher.ts";

export type SetupCount = Execution & { count: number };
const fortnight = 14 * 24 * 60 * 60 * 1000;

// One vote per original user-started thread, including archived threads.
export function createHistoryReader(bb: BbPluginApi) {
  const cache = new Map<string, { createdAt: number; execution: Execution }>();
  return async (projectId: string): Promise<SetupCount[]> => {
    const cutoff = Date.now() - fortnight;
    for (const [id, entry] of cache) if (entry.createdAt < cutoff) cache.delete(id);
    const threads = (await bb.sdk.threads.list({ projectId, hasParent: false })).filter(t =>
      t.createdAt >= cutoff && t.visibility === "visible" && !t.originKind && !t.originPluginId);
    const counts = new Map<string, SetupCount>();
    async function count(thread: typeof threads[number]) {
      let execution = cache.get(thread.id)?.execution;
      if (!execution) {
        const [first] = await bb.sdk.threads.events.list({
          threadId: thread.id, types: ["client/turn/requested"], order: "asc", limit: "1",
        });
        if (first?.type !== "client/turn/requested" || first.data.source !== "spawn" ||
            first.data.initiator !== "user" || first.data.originPluginId) return;
        const { model, reasoningLevel } = first.data.execution;
        if (!model || !reasoningLevel) return;
        execution = { providerId: thread.providerId, model, reasoningLevel };
        cache.set(thread.id, { createdAt: thread.createdAt, execution });
      }
      const key = JSON.stringify([execution.providerId, execution.model, execution.reasoningLevel]);
      const row = counts.get(key);
      if (row) row.count++;
      else counts.set(key, { ...execution, count: 1 });
    }
    for (let i = 0; i < threads.length; i += 6) {
      await Promise.all(threads.slice(i, i + 6).map(count));
    }
    return [...counts.values()].sort((a, b) => b.count - a.count || a.model.localeCompare(b.model) ||
      a.reasoningLevel.localeCompare(b.reasoningLevel) || a.providerId.localeCompare(b.providerId));
  };
}

export function usualSetups(counts: SetupCount[]): SetupCount[] {
  const total = counts.reduce((sum, entry) => sum + entry.count, 0);
  const [first, second, third] = counts;
  if (total < 3 || !first || first.count < 2) return [];
  const close = second && second.count >= 2 && second.count >= first.count * 0.75;
  if (close && (first.count + second.count) * 2 >= total && (!third || third.count < second.count * .75)) {
    return [first, second];
  }
  return first.count * 2 > total ? [first] : [];
}
