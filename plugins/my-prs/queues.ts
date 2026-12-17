import { z } from "zod";

export const queuesSchema = z.array(z.strictObject({
  repo: z.string().trim().max(150).regex(/^[\w.-]+\/[\w.-]+$/, "Use owner/repository."),
  branch: z.string().trim().min(1, "Enter a target branch.").max(255).regex(/^[^\s~^:?*\[\\]+$/, "Invalid branch."),
})).max(100).refine(rows =>
  new Set(rows.map(r => r.repo.toLowerCase() + ":" + r.branch)).size === rows.length,
  "Each repository and branch pair must be unique.",
);

export type Queues = z.infer<typeof queuesSchema>;

export function queueTarget(pr: { repo: string; base: string }, queues: Queues) {
  return queues.some(q => q.repo.toLowerCase() === pr.repo.toLowerCase() && q.branch === pr.base);
}
