import {
  cliCommand,
  defineCli,
  defineRpcContract,
  experimental_PluginRpcRefusal,
  PluginCliError,
  type BbPluginApi,
} from "@get-bb/plugin-sdk";
import { z } from "zod";

const threadIdSchema = z
  .string()
  .trim()
  .regex(/^thr_[a-zA-Z0-9]+$/, "Expected a BB thread ID.");
const resultSchema = z.object({
  threadId: z.string(),
  providerId: z.string(),
  model: z.string(),
});

const reviewInput = z.object({ threadId: threadIdSchema }).strict();

export const rpcContract = defineRpcContract({
  preview: {
    input: reviewInput,
    output: z.object({ modelName: z.string() }),
  },
  review: {
    input: reviewInput,
    output: resultSchema,
  },
});

const FABLE_MODEL = /^(?:claude-)?fable(?:-|$)/;
const ASTRA_MODEL = /^gpt-[\d.]+-astra(?:-|$)/;

function getReviewTarget(providerId: string, sourceModel: string) {
  switch (providerId) {
    case "claude-code":
      return FABLE_MODEL.test(sourceModel)
        ? { providerId: "codex", preferred: "gpt-6.2-astra", family: ASTRA_MODEL }
        : { providerId: "codex", preferred: "gpt-6.2-sol" };
    case "codex":
      return ASTRA_MODEL.test(sourceModel)
        ? { providerId: "claude-code", preferred: "claude-fable-5-2", family: FABLE_MODEL }
        : { providerId: "claude-code", preferred: "claude-opus-5-5" };
    default:
      throw new experimental_PluginRpcRefusal({
        code: "invalid",
        message: "Second opinions are available for Claude Code and Codex threads.",
      });
  }
}

async function resolveReview(sdk: BbPluginApi["sdk"], sourceId: string) {
  const source = await sdk.threads.get({ threadId: sourceId });
  if (source.archivedAt !== null || source.environmentId === null) {
    throw new experimental_PluginRpcRefusal({
      code: "invalid",
      message: "Open an unarchived thread with a ready workspace to start a review.",
    });
  }

  const [environment, execution] = await Promise.all([
    sdk.environments.get({ environmentId: source.environmentId }),
    sdk.threads.defaultExecutionOptions({ threadId: source.id }),
  ]);
  if (
    environment.status !== "ready" ||
    environment.hostLifecycle !== "active" ||
    !environment.path
  ) {
    throw new experimental_PluginRpcRefusal({
      code: "invalid",
      message: "Wait for the source workspace to be ready before starting a review.",
    });
  }

  const target = getReviewTarget(source.providerId, execution?.model ?? "");
  const catalog = await sdk.system.executionOptions({
    environmentId: environment.id,
    providerId: target.providerId,
  });
  const models = catalog.models;
  const { family } = target;
  const familyModels = family ? models.filter((entry) => family.test(entry.model)) : [];
  const model =
    models.find((entry) => entry.model === target.preferred) ??
    familyModels.find((entry) => entry.isDefault) ??
    familyModels[0] ??
    models.find((entry) => entry.isDefault) ??
    models[0];
  if (
    catalog.modelLoadError ||
    !model ||
    !catalog.providers.some((provider) => provider.id === target.providerId)
  ) {
    throw new experimental_PluginRpcRefusal({
      code: "conflict",
      message: `No ${target.providerId} review model is available in the source workspace. Check the provider setup and try again.`,
    });
  }

  return { source, environment, providerId: target.providerId, model };
}

async function startReview(sdk: BbPluginApi["sdk"], sourceId: string) {
  const { source, environment, providerId, model } = await resolveReview(sdk, sourceId);
  const sourceTitle = source.title ?? source.titleFallback ?? source.id;
  const prefix = "Give an independent second opinion on ";
  const mention = `@thread:${source.id}`;
  const review = await sdk.threads.spawn({
    projectId: source.projectId,
    parentThreadId: source.id,
    parentNotifications: "stuck",
    providerId,
    model: model.model,
    environment: { type: "reuse", environmentId: environment.id },
    title: `Review of ${sourceTitle}`,
    sectionId: source.sectionId,
    visibility: source.visibility,
    input: [
      {
        type: "text",
        text: `${prefix}${mention}.\n\nRead the source conversation with \`bb thread log ${source.id} --all\` to understand the user's intent and the latest outcome. Review the PR, plan, local changes, or idea the thread worked on. Inspect linked artifacts or the workspace where relevant. Report the most important findings and tradeoffs with evidence, and say what you could verify. Leave files and the PR untouched. When you finish, send your findings to the source thread with \`bb thread tell ${source.id} --message-file -\`. If the source thread is archived, say so in your final answer instead.`,
        mentions: [
          {
            start: prefix.length,
            end: prefix.length + mention.length,
            resource: {
              kind: "thread",
              label: sourceTitle,
              projectId: source.projectId,
              threadId: source.id,
            },
          },
        ],
      },
    ],
  });
  return { threadId: review.id, providerId: review.providerId, model: model.model };
}

export default function plugin(bb: BbPluginApi): void {
  bb.rpc.register(rpcContract, {
    preview: async ({ threadId }) => {
      const { model } = await resolveReview(bb.sdk, threadId);
      return { modelName: model.displayName || model.model };
    },
    review: ({ threadId }) => startReview(bb.sdk, threadId),
  });

  bb.cli.register(
    defineCli({
      name: "second-opinion",
      summary: "Review a BB thread with another provider",
      commands: {
        review: cliCommand({
          summary: "Start a second-opinion thread",
          positionals: [
            {
              name: "thread-id",
              description: "Source thread ID. Defaults to the current BB thread.",
            },
          ],
          options: {
            json: { type: "boolean", description: "Print the review thread and model as JSON" },
          },
          async run(input, context) {
            const id = threadIdSchema.safeParse(input.positionals["thread-id"] ?? context.threadId);
            if (!id.success) {
              throw new PluginCliError("Pass a BB thread ID or run from inside the source thread.");
            }
            try {
              const result = await startReview(bb.sdk, id.data);
              return {
                exitCode: 0,
                stdout: input.options.json
                  ? JSON.stringify(result)
                  : `Started review ${result.threadId} with ${result.model}.`,
              };
            } catch (error) {
              throw new PluginCliError(
                error instanceof Error ? error.message : "Could not start the review.",
              );
            }
          },
        }),
      },
    }),
  );
}
