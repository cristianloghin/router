import { useCallback, useContext, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { RenderedPathContext, RouteScopeContext, useRouterStore } from "./context";
import { matchPath } from "./matcher";
import type {
  ExtractParams,
  RouteMap,
  RoutePath,
  NavigateArgs,
  BuildPathArgs,
  NavigateOptions,
} from "./types";
import type { SaveUnsaved } from "./unsaved";
import { readQuery } from "../utils/params";
import type { QueryParamSchema, InferQueryState } from "../utils/params";

// ─── useNavigation ────────────────────────────────────────────────────────────

export interface UseNavigationReturn {
  /**
   * Navigate to a route key with typed params (see Register in types).
   * @deprecated Use `useLink` (or `<Link>`) where the user activates
   * something, and `go(link(…))` where nothing is clicked.
   */
  navigate<TPath extends RoutePath>(to: TPath, ...args: NavigateArgs<TPath>): void;
  /**
   * Navigate to a raw path string. Nothing about it is checked.
   * @deprecated Use `useLink` or `go(link(…))`; a query goes in `search`.
   */
  navigate(to: string, options?: NavigateOptions): void;
  back(): void;
  buildPath<TPath extends RoutePath>(path: TPath, ...args: BuildPathArgs<TPath>): string;
}

export function useNavigation(): UseNavigationReturn {
  const store = useRouterStore();
  // Stable refs — these never change, so this hook never causes re-renders.
  const navigate = useCallback(
    (to: string, options?: Parameters<typeof store.navigate>[1]) =>
      store.navigate(to, options),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [store],
  );
  const back = useCallback(() => store.back(), [store]);
  const bPath = useCallback(
    (pattern: string, params: Record<string, string> = {}) =>
      store.buildPath(pattern, params),
    [store],
  );
  return useMemo(() => ({ navigate, back, buildPath: bPath }), [navigate, back, bPath]);
}

// ─── useLocation ─────────────────────────────────────────────────────────────

export interface UseLocationReturn {
  path: string;
  searchParams: URLSearchParams;
  inWorkspace: boolean;
  canGoBack: boolean;
  isTransitioning: boolean;
}

export function useLocation(): UseLocationReturn {
  const store = useRouterStore();

  const snapshot = useSyncExternalStore(
    (cb) => store.subscribe(cb),
    () => store.getSnapshot(),
    () => store.getSnapshot(),
  );

  return useMemo(
    () => ({
      path: snapshot.path,
      searchParams: snapshot.searchParams,
      inWorkspace: snapshot.inWorkspace,
      canGoBack: snapshot.canGoBack,
      isTransitioning: snapshot.isTransitioning,
    }),
    [snapshot.path, snapshot.searchParams, snapshot.inWorkspace, snapshot.canGoBack, snapshot.isTransitioning],
  );
}

// ─── useRoute ─────────────────────────────────────────────────────────────────

export function useRoute<TPath extends RoutePath>(
  path: TPath,
): { matched: boolean; params: ExtractParams<TPath>; exact: boolean } {
  const store = useRouterStore();

  const snapshot = useSyncExternalStore(
    (cb) => store.subscribe(cb),
    () => store.getSnapshot(),
    () => store.getSnapshot(),
  );

  // Inside a RouterView, match against the path it is rendering. The store
  // moves to the next URL as soon as navigation commits, but the view keeps
  // the previous route on screen through the transition — and that route's
  // hooks must keep describing it, or `useParams` returns `{}` to a component
  // that is still rendering its page.
  const renderedPath = useContext(RenderedPathContext);

  return useMemo(() => {
    const currentPath = renderedPath ?? snapshot.path;

    // Exact match
    const { matched, params } = matchPath(path, currentPath);
    if (matched) {
      return { matched: true, params: params as ExtractParams<TPath>, exact: true };
    }

    // Ancestor match: try matching just the prefix portion of currentPath that
    // is the same segment-depth as the pattern. This covers the case where
    // useRoute("/settings") should return matched:true for path "/settings/profile".
    const patternDepth = segmentCount(path);
    const prefixPath = takePrefixSegments(currentPath, patternDepth);
    if (prefixPath !== currentPath) {
      // currentPath is longer (more segments) — check if the prefix matches
      const { matched: ancMatched, params: ancParams } = matchPath(path, prefixPath);
      if (ancMatched) {
        return {
          matched: true,
          params: ancParams as ExtractParams<TPath>,
          exact: false,
        };
      }
    }

    return { matched: false, params: {} as ExtractParams<TPath>, exact: false };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [path, renderedPath, snapshot.path]);
}

function segmentCount(pattern: string): number {
  if (pattern === "/") return 0;
  return pattern.slice(1).split("/").length;
}

/** Returns the first N segments of a path. */
function takePrefixSegments(path: string, n: number): string {
  if (n === 0) return "/";
  const parts = path === "/" ? [] : path.slice(1).split("/");
  if (parts.length <= n) return path;
  return "/" + parts.slice(0, n).join("/");
}

// ─── useParams ────────────────────────────────────────────────────────────────

export function useParams<TPath extends RoutePath>(path: TPath): ExtractParams<TPath> {
  const { params } = useRoute(path);
  return params;
}

// ─── useSearchParams ──────────────────────────────────────────────────────────

export function useSearchParams(): [
  URLSearchParams,
  (next: URLSearchParams | ((prev: URLSearchParams) => URLSearchParams)) => void,
] {
  const store = useRouterStore();

  const searchParams = useSyncExternalStore(
    (cb) => store.subscribe(cb),
    () => store.getSnapshot().searchParams,
    () => store.getSnapshot().searchParams,
  );

  const setSearchParams = useCallback(
    (next: URLSearchParams | ((prev: URLSearchParams) => URLSearchParams)) => {
      const resolved =
        typeof next === "function"
          ? next(store.getSnapshot().searchParams)
          : next;
      store.setSearchParams(resolved);
    },
    [store],
  );

  return [searchParams, setSearchParams];
}

// ─── useQueryState ────────────────────────────────────────────────────────────

export function useQueryState<TSchema extends QueryParamSchema>(
  schema: TSchema,
): [InferQueryState<TSchema>, (patch: Partial<InferQueryState<TSchema>>) => void] {
  const [searchParams, setSearchParams] = useSearchParams();

  const state = useMemo(
    () => readQuery(schema, searchParams),
    // The schema is usually an inline literal; its identity is not a change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [searchParams],
  );

  const setState = useCallback(
    (patch: Partial<InferQueryState<TSchema>>) => {
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        for (const [key, value] of Object.entries(patch)) {
          const descriptor = schema[key];
          if (!descriptor || value === undefined) continue;
          const { type } = descriptor;
          next.delete(key);
          if (type === "string[]" || type === "number[]") {
            for (const v of value as string[]) {
              next.append(key, String(v));
            }
          } else {
            next.set(key, String(value));
          }
        }
        return next;
      });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [setSearchParams, schema],
  );

  return [state, setState];
}

// ─── useMeta ──────────────────────────────────────────────────────────────────

export function useMeta<TMeta extends Record<string, unknown>>(): [
  TMeta,
  (patch: Partial<TMeta>) => void,
] {
  const store = useRouterStore();

  const meta = useSyncExternalStore(
    (cb) => store.subscribe(cb),
    () => store.getSnapshot().meta as TMeta,
    () => store.getSnapshot().meta as TMeta,
  );

  const setMeta = useCallback(
    (patch: Partial<TMeta>) => store.setMeta(patch as Record<string, unknown>),
    [store],
  );

  return [meta, setMeta];
}

// ─── useDirty ─────────────────────────────────────────────────────────────────

export interface UseDirtyOptions {
  /**
   * Lets the `confirmLeave` dialog offer to save before leaving. Return (or
   * resolve to) `true` once the work is saved; `false` or a rejection keeps
   * the user on the page.
   */
  save?: SaveUnsaved;
}

/**
 * Reports unsaved changes. The user is asked before leaving the route this
 * component renders under — not when moving between that route's children, and
 * not on query changes. Any number of components can report.
 *
 * Returns a function that says "this is saved now", for leaving in the same
 * step as saving, before `isDirty` has had a chance to become false:
 *
 * ```tsx
 * const markSaved = useDirty(isDirty);
 * const submit = () => { save(draft); markSaved(); go(link("/notes")); };
 * ```
 *
 * It holds until the component next renders dirty, so later edits are
 * protected again.
 */
export function useDirty(isDirty: boolean, { save }: UseDirtyOptions = {}): () => void {
  const { unsaved } = useRouterStore();
  const route = useContext(RouteScopeContext);
  const path = useContext(RenderedPathContext);
  const [id] = useState(() => ({}));
  const markSaved = useCallback(() => unsaved.clear(id), [unsaved, id]);

  // On every render, not on change: it keeps `save` current, and it is what
  // makes the next edit after markSaved() count.
  useEffect(() => {
    if (!isDirty) {
      unsaved.clear(id);
      return;
    }
    unsaved.report(id, {
      scope: route !== null && path !== null ? { ...route, path } : null,
      save,
    });
  });
  useEffect(() => markSaved, [markSaved]);

  return markSaved;
}

// ─── usePrompt ────────────────────────────────────────────────────────────────

/**
 * Asks before any route change while `when` is true.
 * @deprecated Use `useDirty`, which asks only when the unsaved work would be
 * lost, with `confirmLeave` for the dialog.
 */
export function usePrompt(message: string, when: boolean): void {
  const { unsaved } = useRouterStore();
  const [id] = useState(() => ({}));

  useEffect(() => {
    if (!when) return;
    unsaved.report(id, { scope: "any-route", message });
    return () => unsaved.clear(id);
  }, [unsaved, id, message, when]);
}

// ─── Typed overloads for consumers (re-exported with RouteMap generics) ───────

// These are the internal implementations. The public API re-exports them typed
// against the app's RouteMap via module augmentation or wrapper in AppProvider.
export type { ExtractParams, RouteMap };
