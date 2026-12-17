import { z } from "zod";

export const reviewerSchema = z.object({
  login: z.string(),
  state: z.enum(["approved", "changes", "commented", "requested"]),
  requested: z.boolean(),
  url: z.string().nullable(),
});

export const pullSchema = z.object({
  id: z.string(),
  number: z.number(),
  repo: z.string(),
  title: z.string(),
  url: z.string(),
  excerpt: z.string(),
  updatedAt: z.string(),
  draft: z.boolean(),
  approvals: z.number(),
  required: z.number().nullable(),
  reviewers: z.array(reviewerSchema),
  reviewDecision: z.string().nullable(),
  ci: z.enum(["passed", "failed", "pending", "none"]),
  mergeState: z.string(),
  stackBlocker: z.object({ label: z.string(), url: z.string().nullable() }).nullable(),
  additions: z.number(),
  deletions: z.number(),
  changedFiles: z.number(),
  base: z.string(),
  queueTarget: z.boolean().optional(),
  head: z.string(),
  headRepo: z.string().nullable(),
  headBranch: z.string(),
});
export type Pull = z.infer<typeof pullSchema>;
export type Reviewer = z.infer<typeof reviewerSchema>;

export const snapshotSchema = z.object({
  login: z.string(),
  updatedAt: z.string(),
  pulls: z.array(pullSchema),
  truncated: z.boolean(),
});
export type Snapshot = z.infer<typeof snapshotSchema>;

export function changesRequested(pr: Pull) {
  return pr.reviewDecision === "CHANGES_REQUESTED" || pr.reviewers.some(r => r.state === "changes");
}

export function reviewersNeeded(pr: Pull): number | null {
  if (pr.draft) return 0;
  if (pr.required === null) {
    return pr.reviewDecision === "REVIEW_REQUIRED" && !pr.reviewers.some(r => r.requested) ? null : 0;
  }
  const pending = pr.reviewers.filter(r => r.requested && r.state !== "approved").length;
  return Math.max(0, pr.required - pr.approvals - pending);
}

export function status(pr: Pull): { label: string; tone: string; rank: number } {
  if (pr.draft) return { label: "Draft", tone: "neutral", rank: 6 };
  if (changesRequested(pr)) return { label: "Changes requested", tone: "bad", rank: 0 };
  if (pr.mergeState === "DIRTY") return { label: "Conflicts", tone: "bad", rank: 0 };
  if (pr.ci === "failed") return { label: "Checks failing", tone: "bad", rank: 0 };
  if (pr.stackBlocker) return { label: pr.stackBlocker.label, tone: "warn", rank: 1 };

  const needed = reviewersNeeded(pr);
  if (needed !== 0) return {
    label: needed === null ? "Needs review" : `Needs ${needed} ${needed === 1 ? "reviewer" : "reviewers"}`,
    tone: "warn", rank: 2,
  };
  if (pr.reviewDecision === "REVIEW_REQUIRED" || (pr.required !== null && pr.approvals < pr.required))
    return { label: "Waiting for review", tone: "neutral", rank: 4 };
  if (pr.ci === "pending") return { label: "Checks pending", tone: "info", rank: 4 };
  if (pr.mergeState === "BEHIND") return { label: "Branch behind", tone: "warn", rank: 1 };
  if (["CLEAN", "HAS_HOOKS"].includes(pr.mergeState))
    return { label: "Ready", tone: "good", rank: 3 };
  if (pr.mergeState === "BLOCKED" && pr.queueTarget
    && pr.reviewDecision === "APPROVED" && pr.ci === "passed") {
    return { label: "Ready to enqueue", tone: "good", rank: 3 };
  }
  if (pr.mergeState === "UNKNOWN") return { label: "Checking merge status", tone: "neutral", rank: 5 };
  return { label: "Merge blocked", tone: "warn", rank: 1 };
}
