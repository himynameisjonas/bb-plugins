import type { Pull, Snapshot } from "./model";

type UntilUpdate = { snapshotAt: string; activity: string };
export type Snooze = number | UntilUpdate;
export type Snoozes = Record<string, Snooze>;
export type SnoozeAction = "day" | "week" | "update" | "clear";

function isSnooze(value: unknown): value is Snooze {
  if (typeof value === "number") return Number.isFinite(value);
  return !!value && typeof value === "object"
    && "snapshotAt" in value && typeof value.snapshotAt === "string" && Number.isFinite(Date.parse(value.snapshotAt))
    && "activity" in value && typeof value.activity === "string";
}

export function readSnoozes(key: string): Snoozes {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key) ?? "{}");
    if (stored && typeof stored === "object" && !Array.isArray(stored)) {
      return Object.fromEntries(Object.entries(stored).filter((entry): entry is [string, Snooze] => isSnooze(entry[1])));
    }
  } catch {
    // The browser may have storage disabled.
  }
  return {};
}

export function writeSnoozes(key: string, snoozes: Snoozes) {
  try { localStorage.setItem(key, JSON.stringify(snoozes)); } catch { /* Keep the current view usable. */ }
}

function activity(pr: Pull) {
  return JSON.stringify([
    pr.updatedAt, pr.head, pr.draft, pr.base, pr.ci, pr.reviewDecision,
    pr.reviewers.map(({ login, state, requested, url }) => [login, state, requested, url]),
  ]);
}

export function snoozeUntilUpdate(pr: Pull, snapshotAt: string): Snooze {
  return { snapshotAt, activity: activity(pr) };
}

export function keepSnoozes(snoozes: Snoozes, snapshot: Snapshot, now: number): Snoozes {
  const pulls = new Map(snapshot.pulls.map(pr => [pr.id, pr]));
  const entries = Object.entries(snoozes);
  const remaining = entries.filter(([id, value]) => {
    if (typeof value === "number") return value > now;
    const pr = pulls.get(id);
    return !pr || snapshot.updatedAt <= value.snapshotAt || value.activity === activity(pr);
  });
  return remaining.length === entries.length ? snoozes : Object.fromEntries(remaining);
}
