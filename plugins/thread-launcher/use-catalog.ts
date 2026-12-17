import { useEffect, useMemo, useState } from "react";
import { experimental_useProviders, useSdk, type ComposerSelection } from "@get-bb/plugin-sdk/app";
import { aliasesFor, readCatalog, type Catalog } from "./catalog";
import { modelRouting } from "./model-shortcut";

const empty: Catalog = [];

export function useRefresh() {
  const [revision, refresh] = useState(0);
  useEffect(() => {
    const update = () => { if (!document.hidden) refresh(n => n + 1); };
    window.addEventListener("focus", update);
    document.addEventListener("visibilitychange", update);
    const timer = window.setInterval(update, 5 * 60_000);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", update);
      document.removeEventListener("visibilitychange", update);
    };
  }, []);
  return [revision, () => refresh(n => n + 1)] as const;
}

export function useCatalog(selection: ComposerSelection | null, revision: number) {
  const sdk = useSdk();
  const providers = experimental_useProviders();
  const providerIndex = JSON.stringify(providers.providers.map(p => [p.id, p.available]));
  const scope = JSON.stringify(modelRouting(selection));
  const [snapshot, setSnapshot] = useState<{ scope: string; catalog: Catalog }>();
  useEffect(() => {
    const controller = new AbortController();
    const update = (catalog: Catalog) => {
      if (!controller.signal.aborted) setSnapshot({ scope, catalog });
    };
    readCatalog(sdk.providers, JSON.parse(scope), controller.signal).then(update, () => update([]));
    return () => controller.abort();
  }, [sdk, scope, revision, providerIndex]);
  const catalog = snapshot?.scope === scope ? snapshot.catalog : empty;
  const aliases = useMemo(() => aliasesFor(catalog), [catalog]);
  return { catalog, aliases };
}
