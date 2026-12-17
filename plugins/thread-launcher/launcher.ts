export type Project = {
  id: string;
  name: string;
  kind: string;
  gitRemoteUrl: string | null;
};

export type Execution = { providerId: string; model: string; reasoningLevel: string };
export const presetNames = ["Quick", "Build", "Investigate"] as const;
export type PresetName = typeof presetNames[number];

export const defaults: Record<PresetName, Execution> = {
  Quick: { providerId: "codex", model: "gpt-6.2-sol", reasoningLevel: "low" },
  Build: { providerId: "codex", model: "gpt-6.2-sol", reasoningLevel: "medium" },
  Investigate: { providerId: "codex", model: "gpt-6.2-astra", reasoningLevel: "high" },
};

export function githubRepo(link: string): string | undefined {
  try {
    const url = new URL(link.replace(/^git@github\.com:/i, "https://github.com/"));
    if (url.hostname !== "github.com" || url.port || url.password) return;
    const [, owner, repo] = url.pathname.split("/");
    if (!owner || !repo || !/^[\w-]+$/.test(owner) || !/^[\w.-]+$/.test(repo)) return;
    return owner.toLowerCase() + "/" + repo.replace(/\.git$/i, "").toLowerCase();
  } catch {
    return;
  }
}

export function linkedProjects(text: string, projects: readonly Project[]) {
  const repos = new Set<string>();
  for (const match of text.matchAll(/(?:^|[\s(<\x60\["'])(https?:\/\/github\.com\/[^\s<>)\x60\]"']+|github\.com\/[^\s<>)\x60\]"']+)/gi)) {
    const link = match[1].replace(/[.,;:!?]+$/, "");
    const repo = githubRepo(/^https?:/i.test(link) ? link : "https://" + link);
    if (repo) repos.add(repo);
  }
  return projects.filter(project => {
    const repo = project.gitRemoteUrl && githubRepo(project.gitRemoteUrl);
    return !!repo && repos.has(repo);
  });
}

export function recentProjects(projects: readonly Project[], threads: readonly {
  projectId: string; updatedAt: number; isHidden: boolean; isArchived: boolean;
}[]) {
  const latest = new Map<string, number>();
  for (const thread of threads) {
    if (thread.isHidden || thread.isArchived) continue;
    latest.set(thread.projectId, Math.max(latest.get(thread.projectId) ?? 0, thread.updatedAt));
  }
  return projects.filter(project => project.kind !== "personal" && latest.has(project.id))
    .sort((a, b) => latest.get(b.id)! - latest.get(a.id)!).slice(0, 3);
}

export function matches(actual: Partial<Execution> | null, expected: Execution) {
  return actual?.providerId === expected.providerId && actual.model === expected.model &&
    actual.reasoningLevel === expected.reasoningLevel;
}
