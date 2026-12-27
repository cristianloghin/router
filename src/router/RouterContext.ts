import { buildPath, buildTarget, matchPath, pathnameOf } from "./matcher";
import { isDevelopment } from "../utils/env";
import { HistoryStack, withHistoryIndex, readHistoryIndex } from "./history";
import { normalizeBasePath, toInternal, toExternal } from "./basePath";
import type {
  NavigateOptions,
  NavigationEvent,
  NavigationType,
  RoutePath,
  NavigateArgs,
  LinkValue,
} from "./types";

// ─── State ────────────────────────────────────────────────────────────────────

export interface RouterState {
  path: string;
  searchParams: URLSearchParams;
  isTransitioning: boolean;
  canGoBack: boolean;
  meta: Record<string, unknown>;
  /** True while the address bar shows a workspace URL. */
  inWorkspace: boolean;
  /**
   * Verdict of the guard for the path the app was *launched* on.
   *
   * Only the initial match needs this. Every later navigation — including a
   * browser back/forward — has a route already on screen, so the router simply
   * withholds the commit while a guard settles and the previous route stays
   * visible. On a cold load there is no previous route, so `RouterView` has to
   * be told to render a loading state ("pending") or the not-found fallback
   * ("blocked") instead of the route itself.
   *
   * Defaults to "resolved": a store whose `routeGuard` is never wired, or
   * whose initial route is unguarded, behaves exactly as it did before.
   */
  initialGuard: "resolved" | "pending" | "blocked";
}

// ─── RouterStore ──────────────────────────────────────────────────────────────

/**
 * useSyncExternalStore-compatible store for router state.
 *
 * Owns:
 *  - current path (never a workspace URL)
 *  - search params
 *  - isTransitioning flag
 *  - canGoBack (driven by HistoryStack)
 *  - meta (app-wide typed state)
 *
 * Listens to popstate to react to browser back/forward.
 */
export class RouterStore {
  private state: RouterState;
  private readonly historyStack: HistoryStack;
  private readonly workspaceBasePath: string;
  /** Normalised app-level base path; "" when the app is served from root. */
  private readonly basePath: string;
  private listeners: Set<() => void> = new Set();

  // Navigation lifecycle hooks — wired by AppProvider
  onBeforeNavigate?: (
    event: NavigationEvent & { cancel: () => void },
  ) => void;
  onNavigate?: (event: NavigationEvent) => void;
  onPrompt?: (message: string) => boolean;
  /**
   * Route guard evaluator, wired by AppProvider from route definitions.
   * Returns true to allow, false to block, a string to redirect.
   */
  routeGuard?: (path: string) => boolean | string | Promise<boolean | string>;
  /**
   * Redirect resolver, wired by AppProvider from the route registry. Returns
   * where a path leads once every `redirect` on the way is followed — the
   * path itself when it is not a redirect — or null when it leads nowhere
   * (a redirect cycle).
   */
  resolveRedirect?: (path: string) => string | null;

  private previousPath: string | null = null;
  private attached = false;

  constructor(
    initialMeta: Record<string, unknown> = {},
    workspaceBasePath = "/workspace",
    basePath = "",
  ) {
    this.workspaceBasePath = workspaceBasePath;
    this.basePath = normalizeBasePath(basePath);
    this.historyStack = new HistoryStack();

    const loc = window.location;
    // Strip the app base before testing for the workspace prefix — the two
    // compose in exactly one order, and isWorkspacePath takes internal paths.
    const internalPath = this.toInternal(loc.pathname);
    const inWorkspace = this.isWorkspacePath(internalPath);

    this.state = {
      path: inWorkspace ? "/" : internalPath,
      searchParams: new URLSearchParams(loc.search),
      isTransitioning: false,
      canGoBack: false,
      meta: initialMeta,
      inWorkspace,
      initialGuard: "resolved",
    };
    this.historyStack.seed(this.state.path, inWorkspace ? "" : loc.search);

    this.handlePopState = this.handlePopState.bind(this);
    this.attach();
  }

  /**
   * (Re-)register the popstate listener. Idempotent. AppProvider calls this
   * from its mount effect so the store survives StrictMode's simulated
   * unmount (which runs the cleanup — destroy() — on a store instance that
   * is then reused, since it lives in a ref).
   */
  attach(): void {
    if (this.attached) return;
    window.addEventListener("popstate", this.handlePopState);
    this.attached = true;
  }

  destroy(): void {
    window.removeEventListener("popstate", this.handlePopState);
    this.attached = false;
    this.listeners.clear();
  }

  // ─── useSyncExternalStore interface ──────────────────────────────────────────

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  getSnapshot(): RouterState {
    return this.state;
  }

  // ─── Mutations ────────────────────────────────────────────────────────────────

  navigate(
    to: string,
    options: NavigateOptions = {},
    type: NavigationType = "push",
  ): void {
    const { replace = false, state, params } = options;
    // `resolvedPath` is the full target — it may carry a query string, and it
    // is what reaches the address bar. `routePath` is its pathname half, which
    // is what the router *matches* on: guards, the workspace test, navigation
    // events and `state.path` all take the query-free form.
    const requestedPath = params ? buildPath(to, params) : to;
    const isWorkspace = this.isWorkspacePath(pathnameOf(requestedPath));
    // Redirects are followed before anything else sees the target, so the
    // prompt asks once, and events and guards get the route that will render.
    // Never for workspace URLs: a "/*" redirect must not catch them.
    const resolvedPath = isWorkspace ? requestedPath : this.followRedirects(requestedPath);
    if (resolvedPath === null) return;
    const routePath = pathnameOf(resolvedPath);
    // Spec §3: for workspace navigations, NavigationEvent.to is the origin
    // route (the router's retained path), never the workspace URL.
    const eventTo = isWorkspace ? this.state.path : routePath;
    const eventType: NavigationType = type === "push" && replace ? "replace" : type;

    // Prompt guard
    if (this.onPrompt) {
      // onPrompt returns true if navigation is allowed
      if (!this.onPrompt("")) return;
    }

    // Before-navigate lifecycle
    if (this.onBeforeNavigate) {
      let cancelled = false;
      this.onBeforeNavigate({
        from: this.previousPath,
        to: eventTo,
        type: eventType,
        cancel: () => { cancelled = true; },
      });
      if (cancelled) return;
    }

    // Workspace URLs: update window.location but keep the router's path state unchanged.
    if (isWorkspace) {
      // A workspace URL is a real browser entry, so it must carry an index or
      // a later popstate would misread its position. It reuses the *current*
      // index rather than advancing: spec §4.13 requires canGoBack to read the
      // same before a workspace opens and after it closes, and the router's
      // path is retained across both.
      const wsState = withHistoryIndex(state, this.historyStack.currentIndex);
      if (replace) {
        window.history.replaceState(wsState, "", this.toExternal(resolvedPath));
      } else {
        window.history.pushState(wsState, "", this.toExternal(resolvedPath));
      }
      // Don't update router path state — workspace URL is transparent to the
      // router. Only the inWorkspace flag flips.
      this.setState({ inWorkspace: true });
      this.onNavigate?.({ from: this.previousPath, to: eventTo, type: eventType });
      return;
    }

    // Route guard (spec §2.1): false blocks, string redirects, rejected
    // promise blocks. Sync verdicts keep navigation synchronous.
    if (this.routeGuard) {
      let verdict: boolean | string | Promise<boolean | string>;
      try {
        verdict = this.routeGuard(routePath);
      } catch {
        return;
      }
      if (verdict === false) return;
      if (typeof verdict === "string") {
        this.navigate(verdict, { replace }, type);
        return;
      }
      if (verdict instanceof Promise) {
        void verdict.then(
          (v) => {
            if (v === false) return;
            if (typeof v === "string") {
              this.navigate(v, { replace }, type);
              return;
            }
            this.commitNavigation(resolvedPath, replace, state, type, eventType);
          },
          () => {
            // Rejected promise blocks navigation (spec §2.1).
          },
        );
        return;
      }
    }

    this.commitNavigation(resolvedPath, replace, state, type, eventType);
  }

  private followRedirects(path: string): string | null {
    return this.resolveRedirect ? this.resolveRedirect(path) : path;
  }

  /**
   * Follows redirects from, then runs the route guard against, the path the
   * store was constructed with.
   *
   * The constructor cannot do this itself: both are wired by AppProvider
   * *after* `new RouterStore(...)` returns, so at construction time there is
   * nothing to consult. AppProvider calls this synchronously once wiring is
   * done — before `RouterView` first renders — so a guarded route never gets
   * a frame on screen ahead of its verdict, and a redirecting one never
   * renders at all.
   *
   * Idempotent-ish by construction: AppProvider only initialises the store
   * once, so this runs once per store.
   */
  evaluateInitialRoute(): void {
    // Workspace URLs are transparent to the router — there is no route match
    // to guard, and `state.path` holds the retained route, not the URL.
    if (this.state.inWorkspace) return;

    const launchPath = this.state.path;
    const target = this.followRedirects(launchPath);
    if (target === null) {
      // A redirect cycle: there is no route to show. Stay on the loading
      // state, as for a guard cycle; the registry has reported it.
      this.setState({ initialGuard: "pending" });
      return;
    }
    // Adopted in place rather than navigated to: nothing has rendered, so
    // there is no page to leave, and the target's own guard then gets the
    // launch route's treatment (loading, or the fallback) if it says no.
    if (target !== launchPath) this.adoptLaunchPath(target);

    if (!this.routeGuard) return;

    let verdict: boolean | string | Promise<boolean | string>;
    try {
      verdict = this.routeGuard(this.state.path);
    } catch {
      this.setState({ initialGuard: "blocked" });
      return;
    }
    this.settleInitialGuard(verdict);
  }

  /** Makes `target` the entry the app was launched on. */
  private adoptLaunchPath(target: string): void {
    const path = pathnameOf(target);
    window.history.replaceState(window.history.state, "", this.toExternal(target));
    this.historyStack.seed(path, window.location.search);
    this.setState({ path, searchParams: new URLSearchParams(window.location.search) });
  }

  /**
   * Applies one initial-guard verdict. Recurses exactly once, through the
   * promise arm — the resolved value is a boolean or a string, never another
   * promise.
   */
  private settleInitialGuard(
    verdict: boolean | string | Promise<boolean | string>,
  ): void {
    if (verdict === false) {
      this.setState({ initialGuard: "blocked" });
      return;
    }

    if (typeof verdict === "string") {
      // Stay pending across the redirect. commitNavigation clears it in the
      // same setState that installs the new path, so there is no frame where
      // a resolved flag is paired with the pre-redirect route. If the target
      // is itself blocked the app stays on the loading state — the safe
      // failure mode for a guard cycle, and the misconfiguration is the app's.
      this.setState({ initialGuard: "pending" });
      this.navigate(verdict, { replace: true });
      return;
    }

    if (verdict instanceof Promise) {
      this.setState({ initialGuard: "pending" });
      void verdict.then(
        (v) => { this.settleInitialGuard(v); },
        () => { this.setState({ initialGuard: "blocked" }); },
      );
      return;
    }

    this.setState({ initialGuard: "resolved" });
  }

  private commitNavigation(
    resolvedPath: string,
    replace: boolean,
    state: Record<string, unknown> | undefined,
    type: NavigationType,
    eventType: NavigationType,
  ): void {
    const prevPath = this.previousPath;
    // Same split as navigate(): the URL gets `resolvedPath` whole, every piece
    // of router state gets the pathname. Note that `searchParams` is read back
    // off the address bar *after* the push below — pushState applies
    // synchronously, so the bar is authoritative for the query either way,
    // whether it came in on the target or was already there.
    const routePath = pathnameOf(resolvedPath);

    // Workspace close: restore the origin route by replacing the workspace URL,
    // bypassing the session stack entirely (spec §4.13) — canGoBack reflects
    // the same state it had before the workspace was opened.
    if (type === "workspace-close") {
      // The workspace remembers its origin as a path. When that is the route
      // it was covering, the route gets back the query it had: closing what
      // lay on top must not reset the page beneath.
      const covered = this.historyStack.current;
      const url =
        resolvedPath === covered?.path ? resolvedPath + covered.search : resolvedPath;
      // Relabels the entry in place — same index, same depth, so canGoBack is
      // untouched (spec §4.13).
      this.historyStack.replace(routePath);
      window.history.replaceState(
        withHistoryIndex(state, this.historyStack.currentIndex),
        "",
        this.toExternal(url),
      );
      this.historyStack.setSearch(window.location.search);
      this.previousPath = routePath;
      this.setState({
        path: routePath,
        searchParams: new URLSearchParams(window.location.search),
        canGoBack: this.historyStack.canGoBack,
        inWorkspace: false,
        initialGuard: "resolved",
      });
      this.onNavigate?.({ from: prevPath, to: routePath, type });
      return;
    }

    // The cursor moves first so the index stamped on the entry is the one this
    // navigation lands on. Note the entry records the *destination* — the
    // browser labels the entry you are on, not the one you came from.
    if (replace) {
      this.historyStack.replace(routePath);
      window.history.replaceState(
        withHistoryIndex(state, this.historyStack.currentIndex),
        "",
        this.toExternal(resolvedPath),
      );
    } else {
      this.historyStack.push(routePath);
      window.history.pushState(
        withHistoryIndex(state, this.historyStack.currentIndex),
        "",
        this.toExternal(resolvedPath),
      );
    }

    const newSearch = new URLSearchParams(window.location.search);
    this.historyStack.setSearch(window.location.search);
    this.previousPath = routePath;

    // Reaching a commit means a guard let this navigation through, so whatever
    // the initial match was waiting on no longer applies.
    this.setState({
      path: routePath,
      searchParams: newSearch,
      canGoBack: this.historyStack.canGoBack,
      inWorkspace: false,
      initialGuard: "resolved",
    });

    this.onNavigate?.({ from: prevPath, to: routePath, type: eventType });
  }

  back(): void {
    if (!this.historyStack.canGoBack) return;
    if (this.onPrompt && !this.onPrompt("")) return;
    const prev = this.historyStack.peekBack();
    // Off the stack, not the address bar: history.back() is asynchronous, so
    // the bar still shows the query of the page being left.
    const prevSearch = this.historyStack.peekBackSearch();
    window.history.back();
    this.historyStack.moveTo(this.historyStack.currentIndex - 1);
    if (prev !== undefined) {
      this.setState({
        path: prev,
        searchParams: new URLSearchParams(prevSearch),
        canGoBack: this.historyStack.canGoBack,
      });
      this.onNavigate?.({ from: this.state.path, to: prev, type: "back" });
    }
  }

  /**
   * Internal URL of the entry `back()` returns to: null when there is none,
   * undefined when there is one but the router cannot name it (the browser
   * kept it across a reload).
   */
  peekBackUrl(): string | null | undefined {
    if (!this.historyStack.canGoBack) return null;
    const path = this.historyStack.peekBack();
    return path === undefined ? undefined : path + this.historyStack.peekBackSearch();
  }

  setSearchParams(next: URLSearchParams): void {
    const search = next.toString();
    // Deliberately base-path-agnostic: both branches echo the address bar's
    // own path back (a relative `?query`, or the external pathname verbatim),
    // so there is nothing to translate. Do NOT "fix" this to
    // toExternal(this.state.path) — while a workspace URL is current,
    // state.path holds the retained *route* path, and that would clobber the
    // address bar off the workspace.
    //
    // The entry keeps its state: it is the same entry, and dropping the
    // router's index from it made a later browser-back read as the start of
    // the session.
    window.history.replaceState(
      window.history.state,
      "",
      search ? `?${search}` : window.location.pathname,
    );
    if (!this.state.inWorkspace) this.historyStack.setSearch(window.location.search);
    this.setState({ searchParams: next });
  }

  setMeta(patch: Record<string, unknown>): void {
    this.setState({ meta: { ...this.state.meta, ...patch } });
  }

  setTransitioning(value: boolean): void {
    this.setState({ isTransitioning: value });
  }

  buildPath(pattern: string, params: Record<string, string>): string {
    return buildPath(pattern, params);
  }

  /**
   * Strips the app base from a window.location pathname. Every path the
   * library handles downstream of this is base-free.
   */
  toInternal(pathname: string): string {
    return toInternal(pathname, this.basePath);
  }

  /** Prepends the app base to an internal path, for the address bar. */
  toExternal(path: string): string {
    return toExternal(path, this.basePath);
  }

  /** Takes an INTERNAL path — strip the app base before calling. */
  isWorkspacePath(pathname: string): boolean {
    return pathname === this.workspaceBasePath ||
      pathname.startsWith(this.workspaceBasePath + "/");
  }

  matchPath(pattern: string, pathname: string) {
    return matchPath(pattern, pathname);
  }

  getHistoryStack(): HistoryStack {
    return this.historyStack;
  }

  // ─── popstate handler ─────────────────────────────────────────────────────────

  private handlePopState(): void {
    const loc = window.location;
    const internalPath = this.toInternal(loc.pathname);
    if (this.isWorkspacePath(internalPath)) {
      this.setState({ inWorkspace: true });
      return;
    }

    // Prompt guard. In an installed PWA the back affordance *is* the
    // browser's (Android hardware back, iOS edge-swipe), so popstate has to
    // honour `usePrompt` exactly as `navigate()` and `back()` do — otherwise
    // it is a silent data-loss path around the API that exists to prevent it.
    //
    // popstate fires *after* the URL has already moved, so a refusal is undone
    // by re-pushing the entry the user tried to leave. `state.path` +
    // `state.searchParams` still describe it: nothing below this point has run.
    //
    // Two exemptions, both deliberate:
    //  - leaving a workspace URL (`inWorkspace`) — workspace navigation is
    //    prompt-exempt by design (see the swipe adapter's scroll->URL sync),
    //    and `state.path` holds the retained *route* path there, not the
    //    workspace URL that was in the address bar.
    //  - query-only changes — the route stays mounted, so there is nothing to
    //    lose; the same rule `setSearchParams` already follows.
    // A popstate that lands on the path already showing is not a route change:
    // it is a query-only move, or the browser echoing our own back(). Neither
    // re-prompts and neither re-guards — only the search params move.
    const isRouteChange = !this.state.inWorkspace && internalPath !== this.state.path;

    if (this.onPrompt && isRouteChange && !this.onPrompt("")) {
      this.restoreCurrentUrl();
      return;
    }

    // An entry can predate the redirect on it — history outlives a deploy.
    if (isRouteChange) {
      const target = this.followRedirects(internalPath);
      if (target === null) {
        this.restoreCurrentUrl();
        return;
      }
      if (target !== internalPath) {
        this.redirectFromPopState(target);
        return;
      }
    }

    // Route guard. Unlike the initial match, there *is* a route on screen
    // here, so a pending verdict needs no render state: the commit is simply
    // withheld and the current route stays visible, exactly as it does while
    // an async guard runs during navigate().
    if (this.routeGuard && isRouteChange) {
      let verdict: boolean | string | Promise<boolean | string>;
      try {
        verdict = this.routeGuard(internalPath);
      } catch {
        this.restoreCurrentUrl();
        return;
      }

      if (verdict === false) {
        this.restoreCurrentUrl();
        return;
      }
      if (typeof verdict === "string") {
        this.redirectFromPopState(verdict);
        return;
      }
      if (verdict instanceof Promise) {
        void verdict.then(
          (v) => {
            if (v === false) { this.restoreCurrentUrl(); return; }
            if (typeof v === "string") { this.redirectFromPopState(v); return; }
            this.commitPopState();
          },
          () => { this.restoreCurrentUrl(); },
        );
        return;
      }
    }

    this.commitPopState();
  }

  /** Adopts whatever the address bar currently holds as router state. */
  private commitPopState(): void {
    const loc = window.location;
    // The arriving entry carries the position it was stamped with; an entry
    // with none predates the router and reads as the start of the session.
    const path = this.toInternal(loc.pathname);
    this.historyStack.moveTo(readHistoryIndex() ?? 0, { path, search: loc.search });
    this.setState({
      path,
      searchParams: new URLSearchParams(loc.search),
      canGoBack: this.historyStack.canGoBack,
      inWorkspace: false,
      initialGuard: "resolved",
    });
  }

  /**
   * Undoes a popstate the router refused. The event fires *after* the URL has
   * moved, so the entry the user tried to leave is re-pushed — rebuilt from
   * `state.path` + `state.searchParams`, which nothing has touched yet.
   */
  private restoreCurrentUrl(): void {
    const search = this.state.searchParams.toString();
    window.history.pushState(
      withHistoryIndex(null, this.historyStack.currentIndex),
      "",
      this.toExternal(this.state.path) + (search ? `?${search}` : ""),
    );
  }

  /**
   * A guard or a `redirect` moved a popstate on. The address bar is showing
   * the path that did not render, so the redirect replaces it rather than
   * pushing — leaving that entry in the history would make back/forward
   * oscillate.
   */
  private redirectFromPopState(to: string): void {
    this.navigate(to, { replace: true });
  }

  // ─── Internal ─────────────────────────────────────────────────────────────────

  private setState(patch: Partial<RouterState>): void {
    this.state = { ...this.state, ...patch };
    for (const listener of this.listeners) {
      listener();
    }
  }
}

// ─── Singleton navigate (imperative, outside React) ───────────────────────────

let _store: RouterStore | null = null;

export function setActiveStore(store: RouterStore | null): void {
  _store = store;
}

/**
 * Navigates to a link value — the escape hatch, for when nothing is clicked:
 * a command palette, a target only known at runtime. Works outside React.
 *
 * ```ts
 * go(link("/walls/:id", { params: { id } }));
 * ```
 */
export function go(link: LinkValue): void {
  if (!_store) {
    if (isDevelopment()) {
      console.error(
        `[router] go() to "${link.to}" was ignored: no <AppProvider> is mounted yet.`,
      );
    }
    return;
  }
  _store.navigate(buildTarget(link), {
    ...(link.replace !== undefined ? { replace: link.replace } : {}),
    ...(link.state !== undefined ? { state: link.state } : {}),
  });
}

/** @deprecated Use `useLink` or `<Link>`, and `go(link(…))` where nothing is clicked. */
export function navigate<TPath extends RoutePath>(
  to: TPath,
  ...args: NavigateArgs<TPath>
): void;
/** @deprecated Use `go(link(…))`; a query goes in `search`. */
export function navigate(to: string, options?: NavigateOptions): void;
export function navigate(to: string, options?: NavigateOptions): void {
  _store?.navigate(to, options);
}
