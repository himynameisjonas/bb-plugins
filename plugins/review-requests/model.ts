import { z } from "zod";

export const reviewerSchema = z.object({
  login: z.string(),
  bot: z.boolean(),
  state: z.enum(["approved", "changes", "commented", "requested"]),
  requested: z.boolean(),
  url: z.string().nullable(),
});

export const pullSchema = z.object({
  baseSha: z.string(),
  previous: z
    .object({ sha: z.string(), state: z.string(), url: z.string() })
    .nullable(),
  focus: z.array(z.string()),
  author: z.string(),
  groups: z.array(z.string()).optional(),
  reReview: z.boolean(),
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
  stackBlocker: z
    .object({ label: z.string(), url: z.string().nullable() })
    .nullable(),
  additions: z.number(),
  deletions: z.number(),
  changedFiles: z.number(),
  base: z.string(),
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
  tabs: z.array(z.string()).optional(),
  truncated: z.boolean(),
});
export type Snapshot = z.infer<typeof snapshotSchema>;
