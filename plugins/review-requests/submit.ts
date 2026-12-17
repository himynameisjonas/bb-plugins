import { execFile } from "node:child_process";
import { z } from "zod";
import type { Pull } from "./model";

export const lineSchema = z.object({
  path: z.string().min(1),
  line: z.number().int().positive(),
  side: z.enum(["LEFT", "RIGHT"]),
  body: z.string().trim().min(1).max(65000),
});
export const reviewSchema = z.object({
  id: z.string(),
  login: z.string(),
  head: z.string(),
  event: z.enum(["COMMENT", "APPROVE", "REQUEST_CHANGES"]),
  body: z.string().max(65000),
  comments: z.array(lineSchema).max(100),
});
export type ReviewInput = z.infer<typeof reviewSchema>;
export type LineComment = z.infer<typeof lineSchema>;
export const outcomeSchema = z.object({
  url: z.string().nullable(),
  error: z.string().nullable(),
});

function github(
  path: string,
  signal: AbortSignal,
  payload?: object,
): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      "gh",
      [
        "api",
        "--hostname",
        "github.com",
        path,
        ...(payload ? ["--method", "POST", "--input", "-"] : []),
      ],
      {
        signal,
        timeout: 16000,
        maxBuffer: 4 * 1024 * 1024,
        env: { ...process.env, GH_PROMPT_DISABLED: "1" },
      },
      (error, out, stderr) => {
        if (error) {
          reject(
            new Error(
              stderr.match(/HTTP (403|422)/)?.[0] ?? "GitHub request failed",
            ),
          );
          return;
        }
        try {
          resolve(JSON.parse(out));
        } catch {
          reject(new Error("Invalid response"));
        }
      },
    );
    child.stdin
      ?.on("error", () => {})
      .end(payload ? JSON.stringify(payload) : undefined);
  });
}

export async function publishReview(
  pr: Pull,
  input: ReviewInput,
  signal: AbortSignal,
  request = github,
) {
  const fail = (error: string) => ({ error, url: null });
  if (input.id !== pr.id || input.head !== pr.head)
    return fail("The revision changed. Refresh and review the new diff.");
  if (
    !input.body.trim() &&
    input.event !== "APPROVE" &&
    !(input.comments.length && input.event === "COMMENT")
  )
    return fail("Add a review message first.");
  const path = "repos/" + pr.repo + "/pulls/" + pr.number;
  try {
    const [user, latest] = await Promise.all([
      request("user", signal),
      request(path, signal),
    ]);
    if (z.object({ login: z.string() }).parse(user).login !== input.login)
      return fail("The GitHub account changed. Refresh before posting.");
    const live = z
      .object({
        node_id: z.string(),
        head: z.object({ sha: z.string() }),
        state: z.string(),
        draft: z.boolean(),
      })
      .parse(latest);
    if (
      live.node_id !== pr.id ||
      live.head.sha !== input.head ||
      live.state !== "open" ||
      live.draft
    )
      return fail(
        "The PR changed or is no longer ready for review. Refresh before posting.",
      );
  } catch {
    return fail(
      "Couldn’t verify the account and revision. Nothing was posted.",
    );
  }
  try {
    const result = await request(path + "/reviews", signal, {
      commit_id: pr.head,
      event: input.event,
      ...(input.body.trim() ? { body: input.body } : {}),
      ...(input.comments.length ? { comments: input.comments } : {}),
    });
    const response = z
      .object({
        html_url: z.string().startsWith("https://github.com/"),
        state: z.enum(["APPROVED", "COMMENTED", "CHANGES_REQUESTED"]),
      })
      .parse(result);
    return { url: response.html_url, error: null };
  } catch (error) {
    if (error instanceof Error && error.message === "HTTP 422")
      return fail(
        "GitHub rejected the review. Check the message, line positions and any pending review on GitHub.",
      );
    if (error instanceof Error && error.message === "HTTP 403")
      return fail("GitHub denied this review. Check your permissions.");
    return fail(
      "Couldn’t confirm submission. Check GitHub before retrying to avoid posting twice.",
    );
  }
}
