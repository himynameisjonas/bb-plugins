import { z } from "zod";
import { subjectProject, repoProject, setupLine } from "./draft-setup.ts";
import { effortRequest } from "./effort.ts";
import { mentionedAliases } from "./catalog.ts";
import { githubRepo, linkedProjects, presetNames, type Project } from "./launcher.ts";

const presetCriteria = {
  Quick: "A short factual question or small, clearly scoped edit.",
  Build: "Implement, modify, or fix something with an identifiable outcome.",
  Investigate: "Diagnose unexplained behavior, trace causes, or reason through design trade-offs.",
};
const probability = z.number().min(0).max(1);
const answer = z.discriminatedUnion("type", [
  z.object({ type: z.literal("noul"), noul: probability }),
  z.object({ type: z.literal("choice"), choice: z.string(), probabilities: z.record(z.string(), probability) }),
]);
const response = z.object({ answers: z.record(z.string(), answer) });
export const decisionSchema = z.object({
  projectId: z.string().nullable(),
  preset: z.enum(presetNames).nullable(),
  requestedFamily: z.string().nullable(),
  ambiguousModel: z.boolean(),
});
export type Decision = z.infer<typeof decisionSchema>;

// Recognize short, affirmative launcher instructions. Leave prose and competing names to Jev.
function explicitModel(draft: string, aliases: string[]) {
  if (aliases.length !== 1) return;
  const [alias] = aliases;
  const text = draft.trim().toLowerCase();
  const leading = /^(?:please\s+)?(?:use|using) ([a-z0-9._/-]+)(?:,\s+| to )/.exec(text);
  if (leading?.[1] === alias && !/\b(?:instead|unless|except|only if)\b/.test(text)) return alias;
  const trailing = /^(?:please +)?(?:fix|build|implement|update|review|debug|investigate|refactor|write|test|check|explain) +([\w #/-]+?) +(?:with|using) +([a-z0-9._/-]+?)[.!]?$/.exec(text);
  if (trailing?.[2] !== alias) return;
  if (/\b(?:not|never|avoid|without|instead|compare|comparison|compatibility|integration|support|interoperability|works?|fails?|when|whether|conflicts?|problems? with)\b/.test(trailing[1])) return;
  return alias;
}

export function designRequest(draft: string, projects: Project[], currentProjectId: string, modelAliases: readonly string[]) {
  const selected = projects.find(p => p.id === currentProjectId);
  if (!selected) throw new Error("Refresh the project picker and try again.");
  const linked = linkedProjects(draft, projects);
  const fields = setupLine(draft);
  const subject = linked.length ? undefined : subjectProject(draft, projects);
  const fixed = fields.project ? repoProject(fields.project, projects)
    : subject ?? (selected.kind !== "personal" ? selected : linked.length === 1 ? linked[0] : null);
  const candidates = fixed ? [] : linked.length ? linked : projects.filter(p => p.kind !== "personal");
  const aliases = mentionedAliases(draft, modelAliases);
  const explicit = fields.model ?? effortRequest(draft, new Set(aliases))?.alias ?? explicitModel(draft, aliases);
  const questions: Record<string, { type: "choice" | "noul"; instructions: string; criteria?: Record<string, unknown> }> = {
    work: { type: "choice", instructions: "What kind of work does the author of `draft` want performed?", criteria: presetCriteria },
  };
  if (candidates.length && candidates.length <= 255) {
    const options = Object.fromEntries(candidates.map(p => [p.id, {
      name: p.name, repository: p.gitRemoteUrl ? githubRepo(p.gitRemoteUrl) : undefined,
    }]));
    questions.hasProject = {
      type: "noul", instructions: "Does `draft` identify one particular project from the supplied candidates?",
      criteria: { true: { projects: Object.values(options), evidence: "A project name, unambiguous nickname or project-specific task." },
        false: "Generic task, bare issue number, or several equally plausible projects." },
    };
    questions.project = { type: "choice", instructions: "Which project contains the requested work in `draft`?",
      criteria: options };
  }
  if (aliases.length && !explicit) {
    questions.directsModel = { type: "noul", instructions: "Does the author of `draft` direct a named model to perform this task?",
      criteria: { true: { candidates: aliases, examples: ["using Opus, fix issue 123", "have Sol investigate the Opus bug", "fix the admin screen with Opus"] },
        false: { examples: ["fix the Opus picker", "compare Opus and Sol", "a user wrote ‘use Opus’", "avoid using Opus"] } } };
    if (aliases.length > 1) questions.model = { type: "choice",
      instructions: "Which model is directed to perform the work in `draft`?",
      criteria: Object.fromEntries(aliases.map(a => [a, a + " model family"])) };
  }
  return { payload: { model: "jev-latest", state: { draft }, questions }, fixed, candidates, aliases, explicit };
}

export function interpret(request: ReturnType<typeof designRequest>, raw: unknown): Decision {
  const parsed = response.safeParse(raw);
  const incomplete = () => new Error("TypeSafe returned an incomplete decision. Try again.");
  if (!parsed.success) throw incomplete();
  const answers = parsed.data.answers;
  function yes(id: string) {
    const item = answers[id];
    if (item?.type !== "noul") throw incomplete();
    return item.noul;
  }
  function pick(id: string) {
    const item = answers[id];
    if (item?.type !== "choice" || !Object.hasOwn(request.payload.questions[id].criteria ?? {}, item.choice)
        || item.probabilities[item.choice] === undefined) throw incomplete();
    return item.probabilities[item.choice] >= 0.7 ? item.choice : null;
  }
  const work = pick("work");
  const project = request.payload.questions.project ? pick("project") : null;
  const hasProject = request.payload.questions.hasProject ? yes("hasProject") : 0;
  const intent = request.payload.questions.directsModel ? yes("directsModel") : 0;
  const family = request.payload.questions.model ? pick("model") : request.aliases[0];
  return {
    projectId: request.fixed?.id ?? (hasProject >= 0.7 ? project : null),
    preset: presetNames.find(name => name === work) ?? null,
    requestedFamily: request.explicit ?? (intent >= 0.7 ? family ?? null : null),
    ambiguousModel: intent > 0.3 && (intent < 0.7 || !family),
  };
}

export async function suggestSetup(draft: string, projects: Project[], projectId: string, key: string, modelAliases: readonly string[], send = fetch) {
  const request = designRequest(draft, projects, projectId, modelAliases);
  const result = await send("https://api.typesafe.ai/v1/systemone", {
    method: "POST", redirect: "error", signal: AbortSignal.timeout(15000),
    headers: { Authorization: "Bearer " + key, "Content-Type": "application/json" },
    body: JSON.stringify(request.payload),
  });
  if (!result.ok) throw new Error("TypeSafe returned HTTP " + result.status + ". Check the API key or try again.");
  return interpret(request, await result.json());
}
