import type React from "react";
import { buildTarget, matchPath, pathnameOf, specificity } from "./matcher";
import { isDevelopment } from "../utils/env";
import type { RawRouteMap, RouteDefinitionFor, RouteMap } from "./types";
import type { ConfirmLeaveProps } from "./unsaved";

// ─── defineRoutes ─────────────────────────────────────────────────────────────

/**
 * Declares the app's route map. Each entry is checked against its own key:
 * a component's `params`, a guard's `params`, the `query` prop against the
 * route's schema, and redirect targets against the map's other keys.
 *
 * The `const` type parameter keeps keys and schema literals exact, which is
 * what `Register` types links from.
 */
export function defineRoutes<
  const TMap extends { [K in keyof TMap]: RouteDefinitionFor<K & string, TMap[K], TMap> },
>(map: TMap): TMap {
  for (const [key, definition] of Object.entries(map as unknown as RawRouteMap)) {
    if (!key.startsWith("/")) {
      throw new Error(
        `[router] Route key "${key}" must start with "/". ` +
          `All route keys are absolute path patterns.`,
      );
    }
    if (definition.redirect !== undefined && definition.component !== undefined) {
      throw new Error(
        `[router] Route "${key}" declares both "redirect" and "component". ` +
          `A redirect renders nothing — keep one of them.`,
      );
    }
  }
  return Object.freeze({ ...map });
}

/**
 * Hops after which redirects count as a cycle. A visited set alone would miss
 * a redirect function that names a new path every time.
 */
const MAX_REDIRECTS = 20;

// ─── RouteRegistry ────────────────────────────────────────────────────────────

export class RouteRegistry {
  private readonly keys: string[];
  /** key → direct parent key | null */
  private readonly parentMap: Map<string, string | null>;
  /** key → direct children keys */
  private readonly childrenMap: Map<string, string[]>;
  /** The original route map for definition lookup by RouterView. */
  readonly _routes: RouteMap;

  constructor(routes: RouteMap) {
    this._routes = routes;
    this.keys = Object.keys(routes);
    this.parentMap = new Map();
    this.childrenMap = new Map();

    // Initialise children map
    for (const key of this.keys) {
      this.childrenMap.set(key, []);
    }

    // Build parent graph
    for (const key of this.keys) {
      const def = routes[key]!;

      // Explicit suppression
      if (def.parent === null) {
        this.parentMap.set(key, null);
        continue;
      }

      // Find the longest strict prefix that is also a registered route key
      // and whose last segment aligns with a segment boundary in `key`.
      let bestParent: string | null = null;
      let bestLength = -1;

      for (const candidate of this.keys) {
        if (candidate === key) continue;
        if (!isStrictSegmentPrefix(candidate, key)) continue;
        // A redirect renders nothing, so it has no outlet to nest a child in:
        // "/settings" may redirect to "/settings/profile".
        if (routes[candidate]!.redirect !== undefined) continue;
        if (candidate.length > bestLength) {
          bestParent = candidate;
          bestLength = candidate.length;
        }
      }

      this.parentMap.set(key, bestParent);
      if (bestParent !== null) {
        this.childrenMap.get(bestParent)!.push(key);
      }
    }

    // Cycle detection: throws in development, silent no-op in production (spec §2.1).
    if (isDevelopment()) this.detectCycles();
  }

  /**
   * Returns the ordered render chain for the given pathname, outermost-first.
   * Only the best-matching route at each nesting level is included.
   */
  getMatchChain(pathname: string): string[] {
    // Find all matching route keys, sorted by descending specificity.
    const matches = this.keys
      .filter((key) => matchPath(key, pathname).matched)
      .sort((a, b) => specificity(b) - specificity(a));

    if (matches.length === 0) return [];

    // The most specific match is the leaf.
    const leaf = matches[0]!;

    // Walk up the parent chain to build the outermost-first chain.
    const chain: string[] = [];
    let current: string | null = leaf;
    while (current !== null) {
      chain.unshift(current);
      current = this.parentMap.get(current) ?? null;
    }

    return chain;
  }

  /**
   * Follows `redirect` entries from a path (query allowed) to the one that
   * renders. Returns the path unchanged when it is not a redirect, and null
   * when the redirects never arrive — reported in development, by name.
   */
  resolveRedirect(path: string): string | null {
    const visited = [path];
    let current = path;
    for (;;) {
      const pathname = pathnameOf(current);
      const key = this.getMatchChain(pathname).pop();
      const redirect = key === undefined ? undefined : this._routes[key]!.redirect;
      if (key === undefined || redirect === undefined) return current;

      const target =
        typeof redirect === "function"
          ? redirect(matchPath(key, pathname).params as Record<string, never>)
          : redirect;
      current = typeof target === "string" ? target : buildTarget(target);

      const isCycle = visited.includes(current) || visited.length > MAX_REDIRECTS;
      visited.push(current);
      if (isCycle) {
        if (isDevelopment()) {
          console.error(`[router] Redirect cycle, going nowhere: ${visited.join(" → ")}`);
        }
        return null;
      }
    }
  }

  /** The `confirmLeave` declared by a route or the nearest route above it. */
  findConfirmLeave(key: string | null): React.ComponentType<ConfirmLeaveProps> | undefined {
    for (let k = key; k !== null; k = this.getParent(k)) {
      const dialog = this._routes[k]?.confirmLeave;
      if (dialog !== undefined) return dialog;
    }
    return undefined;
  }

  getParent(path: string): string | null {
    return this.parentMap.get(path) ?? null;
  }

  getChildren(path: string): string[] {
    return this.childrenMap.get(path) ?? [];
  }

  getAll(): string[] {
    return [...this.keys];
  }

  // ─── Private ───────────────────────────────────────────────────────────────

  private detectCycles(): void {
    const visited = new Set<string>();
    const inStack = new Set<string>();

    const visit = (key: string): void => {
      if (inStack.has(key)) {
        throw new Error(`[router] Cycle detected in parent graph at route "${key}".`);
      }
      if (visited.has(key)) return;
      inStack.add(key);
      const parent = this.parentMap.get(key);
      if (parent) visit(parent);
      inStack.delete(key);
      visited.add(key);
    };

    for (const key of this.keys) {
      visit(key);
    }
  }
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Returns true if `prefix` is a strict segment-boundary prefix of `path`.
 *
 * "/settings"  is a prefix of "/settings/profile"  → true
 * "/set"       is NOT a prefix of "/settings"       → false (no segment boundary)
 * "/settings"  is NOT a prefix of "/settings"       → false (not strict)
 */
function isStrictSegmentPrefix(prefix: string, path: string): boolean {
  if (prefix === path) return false;
  // The character in `path` immediately after `prefix` must be "/" or end-of-string.
  if (!path.startsWith(prefix)) return false;
  const charAfter = path[prefix.length];
  return charAfter === "/" || charAfter === undefined;
}
