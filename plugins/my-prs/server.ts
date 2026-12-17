import { queuesSchema, queueTarget } from "./queues";
import { setTimeout as sleep } from "node:timers/promises";
import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { fetchPulls } from "./github";
import { snapshotSchema, type Snapshot } from "./model";
import { relatedThreads, threadLinkSchema } from "./threads";

const refreshInterval = 120_000;

export const rpcContract = defineRpcContract({
  settings: { input: z.null(), output: queuesSchema },
  save_settings: { input: queuesSchema, output: queuesSchema },
  related_threads: { input: z.null(), output: z.record(z.string(), z.array(threadLinkSchema)) },
  list: {
    input: z.object({ refresh: z.boolean() }),
    output: snapshotSchema.extend({ refreshFailed: z.boolean() }),
  },
});

export default async function plugin(bb: BbPluginApi) {
  const key = "mergeQueues";
  let rules = queuesSchema.parse((await bb.storage.kv.get(key)) ?? []);
  let snapshot: Snapshot | undefined;
  let pending: Promise<void> | undefined;
  let threadLookup: ReturnType<typeof relatedThreads> | undefined;
  let refreshFailed = false;
  let lastAttempt = 0;
  const lifetime = new AbortController();
  const stop = () => lifetime.abort();
  bb.onDispose(stop);

  function refresh() {
    if (pending) return pending;
    if (lifetime.signal.aborted) return Promise.resolve();
    pending = fetchPulls(lifetime.signal).then(result => {
      snapshot = result;
      threadLookup = undefined;
      refreshFailed = false;
      bb.realtime.publish("snapshot", null);
    }, () => {
      if (lifetime.signal.aborted || refreshFailed) return;
      refreshFailed = true;
      bb.realtime.publish("snapshot", null);
    }).finally(() => {
      lastAttempt = Date.now();
      pending = undefined;
    });
    return pending;
  }

  bb.rpc.register(rpcContract, {
    async settings() { return rules; },
    async save_settings(next) {
      await bb.storage.kv.set(key, next);
      rules = next;
      bb.realtime.publish("snapshot", null);
      return rules;
    },
    async related_threads() {
      if (!snapshot) return {};
      return threadLookup ??= relatedThreads(bb.sdk, snapshot.pulls, lifetime.signal);
    },
    async list({ refresh: force }) {
      if (force || (!snapshot && Date.now() - lastAttempt >= refreshInterval)) await refresh();
      if (!snapshot) throw new Error("Couldn’t load your pull requests from GitHub.");
      const pulls = snapshot.pulls.map(pr => ({ ...pr, queueTarget: queueTarget(pr, rules) }));
      return { ...snapshot, pulls, refreshFailed };
    },
  });

  bb.background.service("github-refresh", {
    async start(signal) {
      signal.addEventListener("abort", stop, { once: true });
      try {
        while (!signal.aborted && !lifetime.signal.aborted) {
          const untilRefresh = refreshInterval - (Date.now() - lastAttempt);
          if (untilRefresh > 0) await sleep(untilRefresh, undefined, { signal: lifetime.signal });
          else await refresh();
        }
      } catch (error) {
        if (!lifetime.signal.aborted) throw error;
      } finally {
        signal.removeEventListener("abort", stop);
      }
    },
  });
}
