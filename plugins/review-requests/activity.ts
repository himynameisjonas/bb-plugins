import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";
import type { Pull } from "./model";
const run = promisify(execFile);
const query = `query($id:ID!){
 node(id:$id){... on PullRequest{
 headRefOid createdAt url author{login}
 comments(last:60){totalCount nodes{createdAt author{login} bodyText url}}
 reviews(last:60){totalCount nodes{state submittedAt author{login} bodyText url}}
 reviewThreads(last:50){totalCount nodes{isResolved isOutdated comments(last:20){totalCount nodes{createdAt author{login} bodyText url path line originalLine}}}}
 statusCheckRollup{contexts(first:100){totalCount nodes{
 ... on CheckRun{name status conclusion detailsUrl startedAt completedAt}
 ... on StatusContext{context state targetUrl createdAt description}
 }}}
 }}
}`;
export const eventSchema = z.object({
  who: z.string(),
  action: z.string(),
  text: z.string(),
  at: z.string(),
  url: z.string(),
  kind: z.enum(["comment", "review", "check", "opened", "commit"]),
  location: z.string().optional(),
  status: z.string().optional(),
});
export type ActivityEvent = z.infer<typeof eventSchema>;
export const activitySchema = z.object({
  events: z.array(eventSchema),
  partial: z.boolean(),
});
export type Activity = z.infer<typeof activitySchema>;
type Entry = {
  author?: { login: string } | null;
  bodyText: string;
  url: string;
  createdAt: string;
  submittedAt?: string;
  state?: string;
  path?: string;
  line?: number;
  originalLine?: number;
};
type List<T> = { totalCount: number; nodes: T[] };
type Check = {
  name?: string;
  context?: string;
  status?: string;
  conclusion?: string;
  state?: string;
  createdAt?: string;
  completedAt?: string;
  startedAt?: string;
  detailsUrl?: string;
  targetUrl?: string;
  description?: string;
};
type Feed = Entry & {
  headRefOid: string;
  comments: List<Entry>;
  reviews: List<Entry>;
  reviewThreads: List<{
    isResolved: boolean;
    isOutdated: boolean;
    comments: List<Entry>;
  }>;
  statusCheckRollup?: { contexts: List<Check> };
};
const actions: Record<string, string> = {
  APPROVED: "approved",
  CHANGES_REQUESTED: "requested changes",
  COMMENTED: "reviewed",
  DISMISSED: "review dismissed",
};
export async function fetchActivity(
  pr: Pull,
  signal: AbortSignal,
): Promise<Activity> {
  const { stdout } = await run(
    "gh",
    [
      "api",
      "graphql",
      "--hostname",
      "github.com",
      "-f",
      "query=" + query,
      "-f",
      "id=" + pr.id,
    ],
    { signal, timeout: 18000, maxBuffer: 12 * 1024 * 1024 },
  );
  const feed: Feed = JSON.parse(stdout).data.node;
  if (feed.headRefOid !== pr.head) throw new Error("Refresh the queue.");
  const events: ActivityEvent[] = [];
  let partial = false;
  function rows<T>(list: List<T>) {
    if (list.totalCount > list.nodes.length) partial = true;
    return list.nodes;
  }
  function add(
    row: Entry,
    kind: ActivityEvent["kind"],
    action: string,
    status?: string,
  ) {
    const text = kind === "opened" ? "" : row.bodyText;
    events.push({
      who: row.author?.login ?? "ghost",
      kind,
      action,
      text: text.length > 3500 ? text.slice(0, 3500) + "…" : text,
      url: row.url,
      at: row.submittedAt || row.createdAt,
      ...(row.path
        ? {
            location: [row.path, row.line ?? row.originalLine]
              .filter(Boolean)
              .join(":"),
          }
        : {}),
      ...(status ? { status } : {}),
    });
  }
  add(feed, "opened", "opened this PR");
  for (const c of rows(feed.comments)) add(c, "comment", "commented");
  for (const r of rows(feed.reviews))
    if (r.submittedAt) add(r, "review", actions[r.state!] ?? "reviewed");
  for (const thread of rows(feed.reviewThreads)) {
    for (const c of rows(thread.comments))
      add(
        c,
        "comment",
        "commented on code",
        [
          thread.isResolved ? "Resolved" : "Open",
          thread.isOutdated ? "Outdated" : "",
        ]
          .filter(Boolean)
          .join(" · "),
      );
  }
  for (const check of rows(
    feed.statusCheckRollup?.contexts ?? { nodes: [], totalCount: 0 },
  )) {
    const link = check.detailsUrl || check.targetUrl;
    events.push({
      kind: "check",
      who: check.name || check.context || "CI",
      action: (check.conclusion || check.state || check.status || "unknown")
        .toLowerCase()
        .replaceAll("_", " "),
      text: check.description ?? "",
      at: check.completedAt || check.startedAt || check.createdAt || "",
      url: link?.startsWith("https://") ? link : pr.url + "/checks",
    });
  }
  return { events, partial };
}
