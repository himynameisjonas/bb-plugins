import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { Pull, Reviewer, Snapshot } from "./model";

const run = promisify(execFile);
const query = `
query($cursor: String) {
  viewer {
    login
    pullRequests(states: OPEN, first: 25, after: $cursor, orderBy: {field: UPDATED_AT, direction: DESC}) {
      pageInfo { hasNextPage endCursor }
      nodes {
        id number title url bodyText updatedAt isDraft additions deletions changedFiles baseRefName headRefOid headRefName
        headRepository { nameWithOwner }
        reviewDecision mergeStateStatus statusCheckRollup { state }
        repository { nameWithOwner }
        baseRef { branchProtectionRule { requiredApprovingReviewCount } }
        reviewRequests(first: 30) { nodes { requestedReviewer { ... on User { login } ... on Bot { login } ... on Mannequin { login } } } }
        latestReviews(first: 30) { nodes { ...ReviewFields } }
        latestOpinionatedReviews(first: 30) { nodes { ...ReviewFields } }
        stackEntry { position }
        stack {
          entries(first: 50) {
            nodes { position pullRequest { number url state isDraft reviewDecision mergeStateStatus } }
          }
        }
      }
    }
  }
}
fragment ReviewFields on PullRequestReview {
  author { login }
  state url
}
`;

type Actor = { login?: string };
type Review = { author: Actor | null; state: string; url: string };
type Nodes<T> = { nodes: (T | null)[] };
type StackPull = {
  number: number; url: string; state: string; isDraft: boolean;
  reviewDecision: string | null; mergeStateStatus: string;
};
type GithubPull = {
  id: string; number: number; title: string; url: string; bodyText: string; updatedAt: string;
  isDraft: boolean; additions: number; deletions: number; changedFiles: number;
  baseRefName: string; headRefOid: string; headRefName: string; headRepository: { nameWithOwner: string } | null; reviewDecision: string | null; mergeStateStatus: string;
  statusCheckRollup: { state: string } | null;
  repository: { nameWithOwner: string };
  baseRef: { branchProtectionRule: { requiredApprovingReviewCount: number | null } | null } | null;
  reviewRequests: Nodes<{ requestedReviewer: Actor | null }>;
  latestReviews: Nodes<Review>;
  latestOpinionatedReviews: Nodes<Review>;
  stackEntry: { position: number } | null;
  stack: { entries: Nodes<{ position: number; pullRequest: StackPull | null }> } | null;
};
type Page = { data?: { viewer: {
  login: string;
  pullRequests: Nodes<GithubPull> & { pageInfo: { hasNextPage: boolean; endCursor: string | null } };
} }; errors?: unknown[] };

function stackBlocker(pr: GithubPull): Pull["stackBlocker"] {
  if (!pr.stackEntry && !pr.stack) return null;
  const position = pr.stackEntry?.position;
  if (!position) return { label: "Stack status unknown", url: null };
  const predecessors = (pr.stack?.entries.nodes ?? [])
    .filter(entry => entry !== null)
    .filter(entry => entry.position < position)
    .sort((a, b) => b.position - a.position);
  let unknown = predecessors.length !== position - 1;
  for (const { pullRequest: prev } of predecessors) {
    if (!prev) {
      unknown = true;
      continue;
    }
    if (prev.state === "MERGED") continue;
    const reviewBlocked = prev.reviewDecision === "REVIEW_REQUIRED" || prev.reviewDecision === "CHANGES_REQUESTED";
    const mergeState = prev.mergeStateStatus;
    if (prev.state !== "OPEN" || prev.isDraft || reviewBlocked
        || !["CLEAN", "HAS_HOOKS", "UNKNOWN"].includes(mergeState)) {
      return { label: `Blocked by #${prev.number}`, url: prev.url };
    }
    if (mergeState === "UNKNOWN") unknown = true;
  }
  return unknown ? { label: "Stack status unknown", url: null } : null;
}

function readReviewers(pr: GithubPull, viewer: string): Reviewer[] {
  const people = new Map<string, Reviewer>();
  for (const review of [...pr.latestReviews.nodes, ...pr.latestOpinionatedReviews.nodes]) {
    const login = review?.author?.login;
    if (!login || login.toLowerCase() === viewer.toLowerCase()) continue;
    const state = review.state === "APPROVED" ? "approved"
      : review.state === "CHANGES_REQUESTED" ? "changes"
      : review.state === "COMMENTED" ? "commented" : null;
    if (state) people.set(login.toLowerCase(), {
      login, state, url: review.url, requested: false,
    });
  }
  for (const entry of pr.reviewRequests.nodes) {
    const actor = entry?.requestedReviewer;
    if (!actor?.login) continue;
    const key = actor.login.toLowerCase();
    const previous = people.get(key);
    people.set(key, previous ? { ...previous, requested: true } : {
      login: actor.login, state: "requested", url: null, requested: true,
    });
  }
  const rank = { changes: 0, requested: 1, approved: 2, commented: 3 };
  return [...people.values()].sort((a, b) => rank[a.state] - rank[b.state] || a.login.localeCompare(b.login));
}

export function normalize(pr: GithubPull, viewer: string): Pull {
  const reviewers = readReviewers(pr, viewer);
  const check = pr.statusCheckRollup?.state;
  return {
    id: pr.id, number: pr.number, repo: pr.repository.nameWithOwner, title: pr.title, url: pr.url,
    excerpt: pr.bodyText.trim().replace(/\s+/g, " ").slice(0, 360), updatedAt: pr.updatedAt, draft: pr.isDraft,
    approvals: reviewers.filter(r => r.state === "approved").length,
    required: pr.baseRef?.branchProtectionRule?.requiredApprovingReviewCount ?? null,
    reviewers, reviewDecision: pr.reviewDecision, mergeState: pr.mergeStateStatus,
    ci: check === "SUCCESS" ? "passed" : check === "FAILURE" || check === "ERROR" ? "failed" : check ? "pending" : "none",
    stackBlocker: stackBlocker(pr), additions: pr.additions, deletions: pr.deletions,
    changedFiles: pr.changedFiles, base: pr.baseRefName, head: pr.headRefOid,
    headRepo: pr.headRepository?.nameWithOwner ?? null, headBranch: pr.headRefName,
  };
}

export async function fetchPulls(signal?: AbortSignal): Promise<Snapshot> {
  const pulls = new Map<string, Pull>();
  let cursor: string | null = null;
  let truncated = false;
  let login = "";
  for (let page = 0; page < 8; page++) {
    const { stdout } = await run("gh", ["api", "graphql", "--hostname", "github.com", "-f", `query=${query}`,
      ...(cursor ? ["-f", `cursor=${cursor}`] : [])], {
      env: { ...process.env, GH_PROMPT_DISABLED: "1" },
      timeout: 15_000, maxBuffer: 8 * 1024 * 1024, signal,
    });
    const result: Page = JSON.parse(stdout);
    const viewer = result.data?.viewer;
    if (!viewer || result.errors?.length) throw new Error("GitHub returned an incomplete response.");
    login = viewer.login;
    for (const pr of viewer.pullRequests.nodes) {
      if (pr && !pulls.has(pr.id)) pulls.set(pr.id, normalize(pr, login));
    }
    const info = viewer.pullRequests.pageInfo;
    truncated = info.hasNextPage;
    cursor = info.endCursor;
    if (!truncated) break;
    if (!cursor) throw new Error("GitHub did not return a cursor for the next page.");
  }
  return { login, pulls: [...pulls.values()], updatedAt: new Date().toISOString(), truncated };
}
