import {
  definePluginApp,
  experimental_Icon as Icon,
  experimental_THREAD_ACTION_GROUPS,
  useBbNavigate,
  useComposer,
  experimental_usePluginId,
  useRpc,
} from "@get-bb/plugin-sdk/app";
import * as Tooltip from "@radix-ui/react-tooltip";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { toast } from "sonner";
import type { rpcContract } from "./server";
import "./app.css";

const LABEL = "Get a second opinion";

async function openReview(
  rpc: ReturnType<typeof useRpc<typeof rpcContract>>,
  navigate: ReturnType<typeof useBbNavigate>,
  threadId: string,
): Promise<void> {
  try {
    const review = await rpc.call("review", { threadId });
    navigate.toThread(review.threadId);
  } catch (error) {
    toast.error(error instanceof Error ? error.message : "Could not start the review.");
  }
}

function useContextIndicatorGroup() {
  const marker = useRef<HTMLSpanElement>(null);
  const [group, setGroup] = useState<HTMLElement | null>(null);

  useLayoutEffect(() => {
    const composer = marker.current?.closest("[data-follow-up-composer]");
    if (!composer) return;

    function findGroup() {
      const indicator = composer?.querySelector(
        '[data-follow-up-composer-footer] button[aria-label^="Context window "]',
      );
      setGroup(indicator?.parentElement ?? null);
    }

    findGroup();
    const observer = new MutationObserver(findGroup);
    observer.observe(composer, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);

  return { marker, group };
}

function ReviewButton() {
  const { scope } = useComposer();
  const rpc = useRpc<typeof rpcContract>();
  const navigate = useBbNavigate();
  const [starting, setStarting] = useState(false);
  const [preview, setPreview] = useState<{ threadId: string; modelName: string | null } | null>(
    null,
  );
  const [refresh, setRefresh] = useState(0);
  const { marker, group } = useContextIndicatorGroup();
  const pluginId = experimental_usePluginId();
  const threadId = scope.kind === "thread" ? scope.threadId : null;
  const currentPreview = preview?.threadId === threadId ? preview : null;
  const modelName = currentPreview?.modelName;
  const tooltip = modelName
    ? `Ask ${modelName} for a second opinion`
    : currentPreview === null
      ? LABEL
      : "Reviewer model unavailable";

  useEffect(() => {
    if (threadId === null) return;
    let active = true;
    const timeout = window.setTimeout(() => publish(null), 5000);

    function publish(modelName: string | null) {
      if (!active || threadId === null) return;
      active = false;
      window.clearTimeout(timeout);
      setPreview({ threadId, modelName });
    }

    void rpc.call("preview", { threadId }).then(
      ({ modelName }) => publish(modelName),
      () => publish(null),
    );

    return () => {
      active = false;
      window.clearTimeout(timeout);
    };
  }, [rpc, threadId, refresh]);

  if (threadId === null) return null;
  const currentThreadId = threadId;

  async function startReview() {
    setStarting(true);
    try {
      await openReview(rpc, navigate, currentThreadId);
    } finally {
      setStarting(false);
    }
  }

  const button = (
    <Tooltip.Provider delayDuration={250}>
      <Tooltip.Root
        onOpenChange={(open) => {
          if (open && currentPreview !== null) setRefresh((value) => value + 1);
        }}
      >
        <Tooltip.Trigger asChild>
          <button
            type="button"
            className={
              group ? "second-opinion-button second-opinion-button-footer" : "second-opinion-button"
            }
            aria-label={LABEL}
            aria-busy={starting}
            disabled={starting}
            onClick={startReview}
          >
            <Icon name="Eye" aria-hidden />
          </button>
        </Tooltip.Trigger>
        <Tooltip.Portal>
          <Tooltip.Content
            data-bb-plugin-root=""
            data-bb-plugin={pluginId}
            data-bb-portaled-overlay=""
            className="second-opinion-tooltip"
            sideOffset={6}
          >
            {tooltip}
          </Tooltip.Content>
        </Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  );

  return (
    <>
      <span ref={marker} hidden />
      {group
        ? createPortal(
            <span
              data-bb-plugin-root=""
              data-bb-plugin={pluginId}
              className="second-opinion-footer-slot"
            >
              {button}
            </span>,
            group,
          )
        : button}
    </>
  );
}

export default definePluginApp((app) => {
  app.composer.customize({
    id: "review",
    scopes: ["thread"],
    actions: [{ id: "review", component: ReviewButton }],
  });
  app.slots.experimental_threadAction({
    id: "review",
    group: experimental_THREAD_ACTION_GROUPS.open,
    order: 25,
    title: LABEL,
    icon: "Eye",
    useData: () => useRpc<typeof rpcContract>(),
    item: ({ thread, data: rpc, navigate }) => {
      if (thread.archivedAt !== null || !thread.environment?.path) return null;
      return {
        label: LABEL,
        icon: "Eye",
        run: () => openReview(rpc, navigate, thread.id),
      };
    },
  });
});
