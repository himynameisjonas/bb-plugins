import type { BbPluginApi } from "@get-bb/plugin-sdk";
import { z } from "zod";
import type { Pull } from "./model";

export const threadLinkSchema = z.object({
  id: z.string(),
  title: z.string(),
  archived: z.boolean(),
});
export type ThreadLink = z.infer<typeof threadLinkSchema>;
type Sdk = BbPluginApi["sdk"];

function githubRepo(remote: string | null) {
  return remote?.match(/^(?:https?:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)([\w.-]+\/[\w.-]+)\/?$/i)?.[1].replace(/\.git$/i, "").toLowerCase();
}

function branchKey(repo: string, branch: string) {
  return `${repo.toLowerCase()}\0${branch}`;
}

async function pages<T>(read: (offset: number, limit: number) => Promise<T[]>) {
  const values: T[] = [];
  for (let offset = 0; ; offset += 200) {
    const page = await read(offset, 200);
    values.push(...page);
    if (page.length < 200) return values;
  }
}

async function workingThreads(sdk: Sdk, pulls: Pull[], signal: AbortSignal) {
  const [projects, environments, active, archived] = await Promise.all([
    sdk.projects.list({ signal }),
    pages((offset, limit) => sdk.environments.list({ offset, limit, signal })),
    pages((offset, limit) => sdk.threads.list({ archived: false, offset, limit, signal })),
    pages((offset, limit) => sdk.threads.list({ archived: true, offset, limit, signal })),
  ]);
  const repos = new Map(projects.map(project => [project.id, githubRepo(project.gitRemoteUrl)]));
  const byBranch = new Map<string, string[]>();
  for (const pr of pulls) {
    if (!pr.headRepo) continue;
    const key = branchKey(pr.headRepo, pr.headBranch);
    byBranch.set(key, [...(byBranch.get(key) ?? []), pr.id]);
  }
  const byEnvironment = new Map<string, string[]>();
  for (const environment of environments) {
    const repo = repos.get(environment.projectId);
    if (!repo || !environment.branchName) continue;
    const ids = byBranch.get(branchKey(repo, environment.branchName));
    if (ids) byEnvironment.set(environment.id, ids);
  }

  const links: Record<string, ThreadLink[]> = {};
  for (const thread of [...active, ...archived]) {
    const ids = new Set<string>();
    for (const env of [thread.environmentId, ...thread.workEnvironmentIds]) {
      for (const id of (env ? byEnvironment.get(env) : undefined) ?? []) ids.add(id);
    }
    const repo = repos.get(thread.projectId);
    if (repo && thread.environmentBranchName) {
      for (const id of byBranch.get(branchKey(repo, thread.environmentBranchName)) ?? []) ids.add(id);
    }
    for (const id of ids) {
      const current = links[id] ??= [];
      if (current.length < 20 && !current.some(link => link.id === thread.id)) current.push({
        id: thread.id, title: thread.title ?? thread.titleFallback ?? "Untitled thread", archived: thread.archivedAt !== null,
      });
    }
  }
  return links;
}

async function mentioningThreads(sdk: Sdk, pr: Pull, signal: AbortSignal): Promise<ThreadLink[]> {
  const result = await sdk.threads.search({ query: String(pr.number), limitPerGroup: 20, signal });
  return [...result.active.results, ...result.archived.results]
    .filter(({ thread, matches }) => thread.visibility !== "hidden" && matches.some(({ text }) =>
      Array.from(text.matchAll(/https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/pull\/(\d+)|([\w.-]+\/[\w.-]+)#(\d+)/gi)).some(match =>
        (match[1] ?? match[3]).toLowerCase() === pr.repo.toLowerCase() && (match[2] ?? match[4]) === String(pr.number))))
    .map(({ thread }) => ({
      id: thread.id, title: thread.title ?? thread.titleFallback ?? "Untitled thread", archived: thread.archivedAt !== null,
    }));
}

export async function relatedThreads(sdk: Sdk, pulls: Pull[], signal: AbortSignal) {
  const links = await workingThreads(sdk, pulls, signal).catch(() => ({} as Record<string, ThreadLink[]>));
  for (let offset = 0; offset < pulls.length && !signal.aborted; offset += 8) {
    await Promise.all(pulls.slice(offset, offset + 8).map(async pr => {
      const current = links[pr.id] ?? [];
      const mentioned = await mentioningThreads(sdk, pr, signal).catch(() => []);
      const combined = [...current, ...mentioned.filter(link => !current.some(thread => thread.id === link.id))];
      if (combined.length) links[pr.id] = combined;
    }));
  }
  return links;
}
