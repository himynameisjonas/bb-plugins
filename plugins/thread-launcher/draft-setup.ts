import { githubRepo, type Project } from "./launcher.ts";
import { inFence } from "./model-shortcut.ts";

type Fields = { project?: string; model?: string; effort?: string };

export function setupLine(draft: string): Fields {
  const text = draft.trimEnd();
  const start = text.lastIndexOf("\n") + 1;
  const line = text.slice(start).trim();
  if (!/^(?:repo|project|model|effort)\b/i.test(line) || inFence(text.slice(0, start))) return {};
  const field = /(repo|project|model|effort)(?:\s*[:=]\s*|\s+)(?:"([^"]+)"|([\w./-]+))(?:\s*,\s*|\s+|$)/iy;
  const fields: Fields = {};
  let pos = 0;
  while (pos < line.length) {
    const match = field.exec(line);
    if (!match) return {};
    const name = match[1].toLowerCase();
    const key = name === "repo" ? "project" : name as keyof Fields;
    const value = (match[2] ?? match[3]).toLowerCase();
    if (fields[key] && fields[key] !== value) return {};
    fields[key] = value;
    pos = field.lastIndex;
  }
  return fields;
}

export function repoProject(value: string, projects: readonly Project[]) {
  const named = projects.filter(p => p.name.toLowerCase() === value || p.id === value);
  const candidates = named.length ? named : projects.filter(p => {
    const repo = p.gitRemoteUrl && githubRepo(p.gitRemoteUrl);
    return repo && (repo === value || repo.split("/")[1] === value);
  });
  if (candidates.length !== 1) throw new Error(candidates.length
    ? "Several BB projects match " + value + ". Use the project name."
    : "No BB project matches " + value + ".");
  return candidates[0];
}

// Only fix the destination when the opening subject names one catalog project unambiguously.
export function subjectProject(draft: string, projects: Project[]) {
  const subject = draft.trimStart().toLowerCase().replace(/^the\s+/, "");
  const named = projects.filter(p => p.kind !== "personal" && subject.startsWith(p.name.toLowerCase() + " "));
  if (named.length !== 1) return;
  const [project] = named;
  const words = " " + subject.replace(/[^\p{L}\p{N}_.-]+/gu, " ") + " ";
  if (projects.some(p => p !== project && p.kind !== "personal" &&
      words.includes(" " + p.name.toLowerCase() + " "))) return;
  return project;
}
