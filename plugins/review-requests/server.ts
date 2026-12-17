import { groupsSchema, matches } from "./groups";
import { activitySchema, fetchActivity } from "./activity";
import { reviewSchema, outcomeSchema, publishReview } from "./submit";
import { setTimeout as sleep } from "node:timers/promises";
import { defineRpcContract, type BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import { detailsSchema, fetchDetails } from "./details";
import { fetchPulls } from "./github";
import { snapshotSchema, type Snapshot } from "./model";
import { relatedThreads, threadLinkSchema } from "./threads";

const refreshInterval = 120_000;

export const rpcContract = defineRpcContract({
  settings: { input: z.null(), output: groupsSchema },
  save_settings: { input: groupsSchema, output: groupsSchema },
  activity: {
    input: z.object({ id: z.string(), head: z.string() }),
    output: activitySchema,
  },
  publish_review: { input: reviewSchema, output: outcomeSchema },
  details: {
    input: z.object({ id: z.string(), head: z.string(), base: z.string() }),
    output: detailsSchema,
  },
  related_threads: {
    input: z.null(),
    output: z.record(z.string(), z.array(threadLinkSchema)),
  },
  list: {
    input: z.object({ refresh: z.boolean() }),
    output: snapshotSchema.extend({ refreshFailed: z.boolean() }),
  },
});

export default async function plugin(bb: BbPluginApi) {
  const key = "reviewGroups";
  let rules = groupsSchema.parse((await bb.storage.kv.get(key)) ?? []);
  const cache = new Map<string, ReturnType<typeof fetchDetails>>();
  const posting = new Set<string>();
  let snapshot: Snapshot | undefined;
  let pending: Promise<void> | undefined;
  let threadLookup: ReturnType<typeof relatedThreads> | undefined;
  let refreshFailed = false;
  let lastAttempt = 0;
  const lifetime = new AbortController();
  const stop = () => lifetime.abort();
  bb.onDispose(stop);

  let unfiltered: Snapshot | undefined;
  function applyGroups() {
    if (!unfiltered) return;
    const pulls = unfiltered.pulls.flatMap(pr => {
      const groups = matches(pr, rules);
      return !rules.length || groups.length ? [{ ...pr, groups }] : [];
    });
    snapshot = { ...unfiltered, pulls, tabs: rules.map(g => g.name) };
    threadLookup = undefined;
  }

  function refresh() {
    if (pending) return pending;
    if (lifetime.signal.aborted) return Promise.resolve();
    pending = fetchPulls(lifetime.signal)
      .then(
        (result) => {
          if (snapshot?.login !== result.login) cache.clear();
          unfiltered = result;
          applyGroups();
          refreshFailed = false;
          bb.realtime.publish("snapshot", null);
        },
        () => {
          if (lifetime.signal.aborted || refreshFailed) return;
          refreshFailed = true;
          bb.realtime.publish("snapshot", null);
        },
      )
      .finally(() => {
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
      applyGroups();
      bb.realtime.publish("snapshot", null);
      return rules;
    },
    async activity({ id, head }) {
      const pr = snapshot?.pulls.find((p) => p.id === id && p.head === head);
      if (!pr) throw new Error("Refresh the queue first.");
      return fetchActivity(pr, lifetime.signal);
    },
    async publish_review(input) {
      const pr = snapshot?.pulls.find((p) => p.id === input.id);
      if (!pr || snapshot?.login !== input.login)
        return {
          url: null,
          error:
            "This request is no longer in the active queue. Refresh before posting.",
        };
      if (posting.has(pr.id))
        return { url: null, error: "A review is already being submitted." };
      posting.add(pr.id);
      try {
        const result = await publishReview(pr, input, lifetime.signal);
        if (result.url)
          void (pending ?? Promise.resolve()).then(() => refresh());
        return result;
      } finally {
        posting.delete(pr.id);
      }
    },
    async details({ id, head, base }) {
      const pr = snapshot?.pulls.find(
        (p) => p.id === id && p.head === head && p.baseSha === base,
      );
      if (!pr) throw new Error("Refresh the queue first.");
      const key = [id, head, base, pr.previous?.sha].join("/");
      const cached = cache.get(key);
      if (cached) return cached;
      if (cache.size >= 20) cache.delete(cache.keys().next().value!);
      const request = fetchDetails(pr, lifetime.signal);
      cache.set(key, request);
      try {
        return await request;
      } catch (error) {
        cache.delete(key);
        throw error;
      }
    },
    async related_threads() {
      if (!snapshot) return {};
      return (threadLookup ??= relatedThreads(
        bb.sdk,
        snapshot.pulls,
        lifetime.signal,
      ));
    },
    async list({ refresh: force }) {
      if (force || (!snapshot && Date.now() - lastAttempt >= refreshInterval))
        await refresh();
      if (!snapshot)
        throw new Error("Couldn’t load your pull requests from GitHub.");
      return { ...snapshot, refreshFailed };
    },
  });

  bb.background.service("github-refresh", {
    async start(signal) {
      signal.addEventListener("abort", stop, { once: true });
      try {
        while (!signal.aborted && !lifetime.signal.aborted) {
          const untilRefresh = refreshInterval - (Date.now() - lastAttempt);
          if (untilRefresh > 0)
            await sleep(untilRefresh, undefined, { signal: lifetime.signal });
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
