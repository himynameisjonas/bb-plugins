import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { z } from "zod";
import type { Pull } from "./model";

const run = promisify(execFile);
const file = z.object({
  filename: z.string(),
  additions: z.number(),
  deletions: z.number(),
  status: z.string(),
  patch: z.string().optional(),
  previous_filename: z.string().optional(),
});
type File = z.infer<typeof file>;
const commitsSchema = z.array(
  z.object({
    sha: z.string(),
    html_url: z.string(),
    author: z.object({ login: z.string() }).nullable(),
    commit: z.object({
      message: z.string(),
      author: z.object({ name: z.string(), date: z.string() }).nullable(),
    }),
  }),
);
export const detailsSchema = z.object({
  commits: commitsSchema.nullable(),
  commitCount: z.number(),
  files: z.array(file),
  delta: z.array(file),
  comparison: z.enum([
    "none",
    "ahead",
    "rewritten",
    "unavailable",
    "replacement",
  ]),
});
export type Details = z.infer<typeof detailsSchema>;

function bounded(files: File[]) {
  let budget = 480_000;
  return files.map((f) => {
    if (!f.patch || f.patch.length > Math.min(100_000, budget)) {
      const { patch, ...metadata } = f;
      return metadata;
    }
    budget -= f.patch.length;
    return f;
  });
}

export function replacement(old: File[], next: File[]) {
  const a = old[0],
    b = next[0];
  if (
    old.length !== 1 ||
    next.length !== 1 ||
    a.filename !== b.filename ||
    !a.patch ||
    !b.patch ||
    [a, b].some(
      (f) => f.additions !== 1 || f.deletions !== 1 || f.status !== "modified",
    )
  )
    return;
  const before = a.patch.split("\n"),
    after = b.patch.split("\n");
  const i = before.findIndex((line) => line.startsWith("+"));
  if (
    i < 0 ||
    !after[i]?.startsWith("+") ||
    before[i] === after[i] ||
    before.length !== after.length ||
    before.some((line, j) => j !== i && after[j] !== line)
  )
    return;
  return { ...b, patch: "-" + before[i].slice(1) + "\n" + after[i] };
}

export async function fetchDetails(
  pr: Pull,
  signal: AbortSignal,
): Promise<Details> {
  async function get(path: string) {
    const { stdout } = await run(
      "gh",
      ["api", "--hostname", "github.com", "repos/" + pr.repo + "/" + path],
      {
        signal,
        timeout: 14000,
        maxBuffer: 12 * 1024 * 1024,
        env: { ...process.env, GH_PROMPT_DISABLED: "1" },
      },
    );
    return JSON.parse(stdout);
  }
  async function compare(): Promise<Pick<Details, "comparison" | "delta">> {
    const old = pr.previous?.sha;
    if (!old || old === pr.head) return { comparison: "none", delta: [] };
    const result = await get(
      "compare/" + old + "..." + pr.head + "?per_page=1",
    );
    if (result.status === "ahead" && result.files?.length < 300) {
      return {
        comparison: "ahead",
        delta: bounded(file.array().parse(result.files)),
      };
    }
    if (result.status !== "diverged")
      return { comparison: "unavailable", delta: [] };
    if (result.ahead_by === 1 && result.behind_by === 1) {
      const [a, b] = await Promise.all([
        get("commits/" + old),
        get("commits/" + pr.head),
      ]);
      if (
        a.parents.length === 1 &&
        b.parents.length === 1 &&
        a.parents[0].sha === b.parents[0].sha
      ) {
        const change = replacement(
          file.array().parse(a.files),
          file.array().parse(b.files),
        );
        if (change) return { comparison: "replacement", delta: [change] };
      }
    }
    return { comparison: "rewritten", delta: [] };
  }
  const path = "pulls/" + pr.number;
  async function commits() {
    const rows: z.infer<typeof commitsSchema> = [];
    for (let page = 1; page <= 3; page++) {
      const entries = commitsSchema.parse(
        await get(path + "/commits?per_page=100&page=" + page),
      );
      rows.push(
        ...entries.map((entry) => ({
          ...entry,
          commit: {
            ...entry.commit,
            message: entry.commit.message.slice(0, 2000),
          },
        })),
      );
      if (entries.length < 100) break;
    }
    return rows;
  }
  const [files, comparison, history] = await Promise.all([
    get(path + "/files?per_page=100").then((rows) =>
      bounded(file.array().parse(rows)),
    ),
    compare().catch(() => ({ comparison: "unavailable" as const, delta: [] })),
    commits().catch(() => null),
  ]);
  const latest = await get(path);
  if (latest.head.sha !== pr.head || latest.base.sha !== pr.baseSha)
    throw new Error("The PR changed. Refresh the queue.");
  return {
    files,
    ...comparison,
    commits: history,
    commitCount: latest.commits,
  };
}
