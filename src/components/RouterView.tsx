import React, { Suspense, useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useSyncExternalStore } from "react";
import { RenderedPathContext, RouteScopeContext, useRouterStore } from "../router/context";
import { useRouteRegistry } from "../router/registryContext";
import { useAppConfig } from "../provider/context";
import { matchPathPrefix } from "../router/matcher";
import { RouteBoundary, resolveLoading } from "../router/boundaries";
import { readQuery, type QueryParamSchema } from "../utils/params";
import type { RouteErrorProps } from "../router/types";

// ─── Types ────────────────────────────────────────────────────────────────────

export interface RouterViewProps {
  fallback?: React.ComponentType<{ path: string }> | React.ReactNode;
  scrollRestoration?: "top" | "restore" | "none";
}

// ─── RouterView ───────────────────────────────────────────────────────────────

export function RouterView(props: RouterViewProps): React.ReactElement {
  return (
    <>
      <MatchedRoutes {...props} />
      <LeaveDialogHost />
    </>
  );
}

// ─── LeaveDialogHost ──────────────────────────────────────────────────────────

/**
 * Shows the app's `confirmLeave` dialog while a navigation is held. It lives
 * here rather than in AppProvider so that the dialog sees the contexts (theme,
 * translations) the app wraps around its routes.
 */
function LeaveDialogHost(): React.ReactElement | null {
  const { unsaved } = useRouterStore();
  const [host] = useState(() => ({}));
  useEffect(() => unsaved.attachHost(host), [unsaved, host]);
  const question = useSyncExternalStore(
    unsaved.subscribe,
    unsaved.getQuestion,
    unsaved.getQuestion,
  );
  if (question === null || question.host !== host) return null;
  // A lazy dialog must not suspend the page that holds the unsaved work.
  return (
    <Suspense fallback={null}>
      <question.Dialog {...question.props} />
    </Suspense>
  );
}

// ─── MatchedRoutes ────────────────────────────────────────────────────────────

function MatchedRoutes({
  fallback,
  scrollRestoration = "top",
}: RouterViewProps): React.ReactElement {
  const store = useRouterStore();
  const registry = useRouteRegistry();
  const appConfig = useAppConfig();
  // Fallback resolution (spec §2.1): route-level → AppConfig default → library default.
  const defaultLoading = appConfig.defaultLoading;
  const defaultError = appConfig.defaultError;
  const containerRef = useRef<HTMLDivElement>(null);
  const savedScrollRef = useRef<Map<string, number>>(new Map());
  const [notFoundPath, setNotFoundPath] = useState<string | null>(null);

  const storePath = useSyncExternalStore(
    (cb) => store.subscribe(cb),
    () => store.getSnapshot().path,
    () => store.getSnapshot().path,
  );

  const initialGuard = useSyncExternalStore(
    (cb) => store.subscribe(cb),
    () => store.getSnapshot().initialGuard,
    () => store.getSnapshot().initialGuard,
  );

  // Transition semantics (spec §3.1): route changes are applied inside
  // React.startTransition via local state, so the previous route stays
  // visible while a new lazy route loads. useSyncExternalStore updates
  // cannot themselves be transitions, hence the mirrored state.
  const [mirroredPath, setMirroredPath] = useState(storePath);
  const [isPending, startTransition] = useTransition();

  // Until a route has actually rendered there is nothing for the mirror to
  // preserve, and pinning to it is actively wrong: when an initial guard
  // resolves by redirecting, the mirror still holds the *guarded* path for one
  // frame, which would put the gated route on screen after the guard rejected
  // it. Track the store directly until the first route commits, then hand over
  // to the mirror so lazy-route transitions keep working as before.
  const hasRenderedRouteRef = useRef(false);
  const path = hasRenderedRouteRef.current ? mirroredPath : storePath;

  useEffect(() => {
    if (initialGuard === "resolved") hasRenderedRouteRef.current = true;
  }, [initialGuard]);

  useEffect(() => {
    if (storePath !== path) {
      startTransition(() => {
        setMirroredPath(storePath);
      });
    }
  }, [storePath, path]);

  // Drive useLocation().isTransitioning from the pending flag.
  useEffect(() => {
    store.setTransitioning(isPending);
  }, [isPending, store]);

  const prevPathRef = useRef<string>(path);

  // Clear a notFound() raised on a path we have since left. On a route's
  // first render this effect commits together with the boundary's
  // componentDidCatch → setNotFoundPath(path), and React 18 and 19 apply the
  // two updates in different orders — an unconditional reset lost the 404
  // under React 19. The updater keeps a value raised for the current path,
  // so either order converges; rendering only on `=== path` (below) keeps a
  // stale value from showing the fallback for one commit after navigating.
  useEffect(() => {
    setNotFoundPath((current) => (current === path ? current : null));
  }, [path]);

  // Scroll management
  useEffect(() => {
    const prevPath = prevPathRef.current;
    if (prevPath === path) return;

    if (scrollRestoration === "top") {
      window.scrollTo(0, 0);
    } else if (scrollRestoration === "restore") {
      // Save outgoing scroll position
      savedScrollRef.current.set(prevPath, window.scrollY);
      // Restore incoming scroll position (or go to top)
      const saved = savedScrollRef.current.get(path) ?? 0;
      window.scrollTo(0, saved);
    }
    // "none" → do nothing

    prevPathRef.current = path;
  }, [path, scrollRestoration]);

  // Focus management after route change. preventScroll is load-bearing:
  // focus() scrolls the focused element into view, bypassing scroll-snap —
  // when the route view sits inside a scroll container (e.g. the swipe
  // deck's root page), a route change during a programmatic scroll would
  // yank that container back to reveal the focused element.
  useEffect(() => {
    if (!containerRef.current) return;
    const autofocusEl = containerRef.current.querySelector<HTMLElement>("[data-autofocus]");
    if (autofocusEl) {
      autofocusEl.focus({ preventScroll: true });
    } else {
      containerRef.current.focus({ preventScroll: true });
    }
  }, [path]);

  // Build render chain
  const chain = registry.getMatchChain(path);

  type RouteDef = {
    component: React.ComponentType<RouteElementProps>;
    query?: QueryParamSchema;
    index?: React.ComponentType;
    loading?: React.ComponentType | React.ReactNode;
    error?: React.ComponentType<RouteErrorProps>;
    parent?: null;
  };
  const routeMap = registry._routes as Record<string, RouteDef>;

  // Initial-guard render states (spec §2.1). Only the launch route reaches
  // here: every later navigation, popstate included, keeps the route already
  // on screen while its guard settles, so there is nothing to stand in for.
  //  - pending: the guard returned a promise and nothing has been rendered
  //    yet. Show the same chain a lazy route shows — the launch route's own
  //    `loading`, else `defaultLoading`, else nothing.
  //  - blocked: the guard said no and named no redirect. Show what an unknown
  //    URL shows; "you may not see this" and "this does not exist" are
  //    deliberately indistinguishable.
  if (initialGuard !== "resolved") {
    const leafKey = chain[chain.length - 1];
    const leafLoading = leafKey ? routeMap[leafKey]?.loading : undefined;
    return (
      <div ref={containerRef} tabIndex={-1} style={{ outline: "none" }}>
        {initialGuard === "pending"
          ? resolveLoading(leafLoading ?? defaultLoading)
          : renderFallback(fallback, path)}
      </div>
    );
  }

  // Fallback when nothing matches OR notFound() was called from a route component
  if (chain.length === 0 || notFoundPath === path) {
    return (
      <div ref={containerRef} tabIndex={-1} style={{ outline: "none" }}>
        {renderFallback(fallback, path)}
      </div>
    );
  }

  // Render inside-out: innermost first, pass outlet upward.
  let outlet: React.ReactNode = null;
  for (let i = chain.length - 1; i >= 0; i--) {
    const key = chain[i]!;
    const def = routeMap[key]!;
    // Prefix match, not exact: an ancestor's pattern is shorter than the path
    // whenever a deeper child is matched, and `/videowalls/:id` still has to
    // know which wall it is rendering while `/videowalls/:id/live` is on
    // screen. For the leaf this is the same match `matchPath` would give.
    const { params } = matchPathPrefix(key, path);

    // The chain's leaf *is* the matched route, so reaching it means the path
    // terminates here and this route's index (if any) is what fills its
    // outlet. Testing `path === key` instead only ever held for static keys —
    // a parametric route's index never rendered at all.
    const isLeaf = i === chain.length - 1;
    const isExactParent = isLeaf && def.index !== undefined;

    const InnerComponent = def.component;
    const capturedOutlet = outlet;
    const capturedKey = key;

    // For the parent with index: render index as outlet if path is exactly the parent
    let resolvedOutlet: React.ReactNode = capturedOutlet;
    if (isExactParent && def.index) {
      const IndexComponent = def.index;
      resolvedOutlet = (
        <RouteScopeContext.Provider value={{ key, isIndex: true }}>
          <IndexComponent />
        </RouteScopeContext.Provider>
      );
    }

    const element = def.query ? (
      <QueryRoute
        component={InnerComponent}
        schema={def.query}
        path={path}
        params={params}
        outlet={resolvedOutlet}
      />
    ) : (
      <InnerComponent params={params} outlet={resolvedOutlet} />
    );

    // NOTE: deliberately not keyed by route — the boundary fiber persists per
    // nesting depth so startTransition can keep the previous route visible
    // while a new lazy route loads (a newly mounted Suspense boundary would
    // show its fallback immediately instead).
    outlet = (
      <RouteBoundary
        path={capturedKey}
        onNotFound={() => { setNotFoundPath(path); }}
        {...(def.loading !== undefined ? { loading: def.loading } : {})}
        {...(defaultLoading !== undefined ? { defaultLoading } : {})}
        {...(def.error !== undefined ? { error: def.error } : {})}
        {...(defaultError !== undefined ? { defaultError } : {})}
      >
        <RouteScopeContext.Provider value={{ key, isIndex: false }}>
          {element}
        </RouteScopeContext.Provider>
      </RouteBoundary>
    );
  }

  // Routes read their params against the path being rendered (see
  // RenderedPathContext): during a transition that is the mirror, not the
  // store, and a route must describe the page it is on screen for.
  return (
    <div ref={containerRef} tabIndex={-1} style={{ outline: "none" }}>
      <RenderedPathContext.Provider value={path}>{outlet}</RenderedPathContext.Provider>
    </div>
  );
}

// ─── QueryRoute ───────────────────────────────────────────────────────────────

interface RouteElementProps {
  params: Record<string, string>;
  outlet: React.ReactNode;
  query?: Record<string, unknown>;
}

/**
 * Renders a route that declares a `query`, delivering it as a prop. A
 * component of its own so that only such routes re-render when the query
 * changes; RouterView itself does not subscribe to it.
 *
 * The store moves to the next URL while this route may still be on screen
 * (see RenderedPathContext), and the query it holds then belongs to that
 * route. So the prop follows the store only while the store is on `path`, and
 * otherwise keeps the last query that was this route's own.
 */
function QueryRoute({
  component: Component,
  schema,
  path,
  params,
  outlet,
}: RouteElementProps & {
  component: React.ComponentType<RouteElementProps>;
  schema: QueryParamSchema;
  path: string;
}): React.ReactElement {
  const store = useRouterStore();
  const getOwnSearch = () => {
    const state = store.getSnapshot();
    return state.path === path ? state.searchParams : null;
  };
  const ownSearch = useSyncExternalStore(
    useCallback((cb: () => void) => store.subscribe(cb), [store]),
    getOwnSearch,
    getOwnSearch,
  );
  // State set during render rather than a ref: a transition's render can be
  // thrown away, and a ref written there would leak the next route's query
  // into the one still showing.
  const [heldSearch, setHeldSearch] = useState(() => ownSearch ?? new URLSearchParams());
  if (ownSearch !== null && ownSearch !== heldSearch) setHeldSearch(ownSearch);
  const search = ownSearch ?? heldSearch;

  const query = useMemo(() => readQuery(schema, search), [schema, search]);
  return <Component params={params} outlet={outlet} query={query} />;
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function renderFallback(
  fallback: RouterViewProps["fallback"],
  path: string,
): React.ReactNode {
  if (fallback === undefined || fallback === null) return null;
  if (typeof fallback === "function") {
    const Fallback = fallback as React.ComponentType<{ path: string }>;
    return <Fallback path={path} />;
  }
  return fallback as React.ReactNode;
}
