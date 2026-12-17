import { supports, type Model } from "./catalog.ts";

// Match a setup clause at the start or end of a prompt, outside quoted prose.
export function effortRequest(draft: string, aliases: { has(name: string): boolean }) {
  const text = draft.trim().toLowerCase().replace(/[.!]+$/, "");
  const clauses = text.split(/[,;\n]/);
  const last = clauses.at(-1)!.trim();
  const suffix = last.split(/\s+(?:with|using|at)\s+/).at(-1);
  const candidates = [last];
  if (suffix && suffix !== last && !/\b(?:avoid|not|never|without|compare)\b|["'`“”]/.test(last)) candidates.push(suffix);
  if (clauses.length > 1) candidates.push(clauses[0].trim());
  for (const candidate of candidates) {
    const clause = candidate.replace(/^(?:please\s+)?(?:use|using|with|at|set)\s+/, "");
    const match = /^(?:(\S+)\s+)?(?:(extra[ -]high|[\w-]+)\s+(?:reasoning\s+)?effort|(?:reasoning\s+)?effort(?:\s*[:=]\s*|\s+(?:to\s+)?)(extra[ -]high|[\w-]+))$/.exec(clause);
    if (!match || (match[1] && !aliases.has(match[1]))) continue;
    const raw = match[2] ?? match[3];
    const effort = /^extra[ -]high$/.test(raw) ? "xhigh" : raw === "maximum" ? "max" : raw;
    return { alias: match[1] as string | undefined, effort };
  }
}

export function selectEffort(model: Model, requested: string | undefined, preferred?: string, current?: string) {
  if (requested) {
    if (!supports(model, requested)) throw new Error(model.displayName + " doesn’t support " + requested + " effort.");
    return requested;
  }
  if (preferred && supports(model, preferred)) return preferred;
  if (current && supports(model, current)) return current;
  return model.defaultReasoningEffort;
}
