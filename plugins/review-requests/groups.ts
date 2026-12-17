import { z } from "zod";

const groupSchema = z.strictObject({
  name: z.string().trim().min(1, "Enter a tab name.").max(48),
  fallback: z.boolean(),
  authors: z.array(z.string().max(64).regex(/^[\w-]+(?:\[bot\])?$/, "Use GitHub logins.")).max(100),
  repos: z.array(z.string().max(150).regex(/^[\w.-]+\/[\w.-]+$/, "Use owner/repository.")).max(100),
}).refine(g => g.fallback ? !g.authors.length : !!(g.authors.length || g.repos.length),
  "Add an author or repository to each matching group.");

export const groupsSchema = z.array(groupSchema).max(8)
  .refine(rows => rows.filter(g => g.fallback).length <= 1, "Only one group can collect unmatched reviews.")
  .refine(rows => new Set(["all groups", ...rows.map(g => g.name.toLowerCase())]).size === rows.length + 1,
    "Use unique names. All groups is reserved.");

export type Groups = z.infer<typeof groupsSchema>;

export function matches(pr: { author: string; repo: string }, rules: Groups) {
  const has = (values: string[], text: string) => values.some(v => v.toLowerCase() === text.toLowerCase());
  const names = rules.filter(g => !g.fallback && (has(g.authors, pr.author) || has(g.repos, pr.repo))).map(g => g.name);
  const fallback = rules.find(g => g.fallback);
  if (!names.length && fallback && !has(fallback.repos, pr.repo)) names.push(fallback.name);
  return names;
}
