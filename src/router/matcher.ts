import { searchToString, type SearchValues } from "../utils/params";

/**
 * Splits a path string into its non-leading-slash segments.
 * Preserves empty trailing segments so that trailing slash is detectable.
 *
 * "/"          → []
 * "/settings"  → ["settings"]
 * "/settings/" → ["settings", ""]   ← trailing slash leaves an empty segment
 * "/a/b/c"     → ["a", "b", "c"]
 */
function splitPath(p: string): string[] {
  if (p === "/") return [];
  return p.slice(1).split("/");
}

// ─── segment encoding ─────────────────────────────────────────────────────────

/**
 * Decodes one path segment, falling back to the raw text when it is not valid
 * percent-encoding — `decodeURIComponent` throws on e.g. "100%".
 *
 * The counterpart to the `encodeURIComponent` in `buildPath`: values go into
 * a URL encoded so they cannot restructure it, and come back out decoded so
 * `useParams()` sees what was put in.
 */
export function decodeSegment(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

// ─── matchPath ────────────────────────────────────────────────────────────────

export function matchPath(
  pattern: string,
  pathname: string,
): { matched: boolean; params: Record<string, string> } {
  const noMatch = { matched: false, params: {} } as const;
  const patternParts = splitPath(pattern);
  const pathParts = splitPath(pathname);
  const wildcardIdx = patternParts.indexOf("*");

  if (wildcardIdx !== -1) {
    // Wildcard is always the last segment. Anything before it must match exactly.
    const staticParts = patternParts.slice(0, wildcardIdx);
    if (pathParts.length < staticParts.length) return noMatch;

    const params: Record<string, string> = {};
    for (let i = 0; i < staticParts.length; i++) {
      const p = staticParts[i]!;
      const v = pathParts[i]!;
      if (p.startsWith(":")) {
        if (!v) return noMatch;
        params[p.slice(1)] = decodeSegment(v);
      } else if (p !== v) {
        return noMatch;
      }
    }
    // Decoded per segment, then rejoined: the separators are structure, the
    // segments are values.
    params["*"] = pathParts
      .slice(staticParts.length)
      .map(decodeSegment)
      .join("/");
    return { matched: true, params };
  }

  // Non-wildcard: lengths must match exactly (this also rejects trailing slashes).
  if (patternParts.length !== pathParts.length) return noMatch;

  return matchSegments(patternParts, pathParts);
}

/**
 * Like `matchPath`, but tolerates a pathname that continues past the pattern.
 *
 * This is how an *ancestor* in a matched chain reads its own params: the leaf
 * of `/videowalls/:id/live/:cameraId` matches the whole path, while the
 * `/videowalls/:id` layout above it still has to know which wall it is
 * rendering. `matchPath` refuses that (its segment counts differ), which is
 * correct for choosing a leaf and wrong for reading an ancestor.
 *
 * Identical to `matchPath` when the counts do line up, so callers walking a
 * chain can use it for every entry, leaf included.
 */
export function matchPathPrefix(
  pattern: string,
  pathname: string,
): { matched: boolean; params: Record<string, string> } {
  const patternParts = splitPath(pattern);
  const pathParts = splitPath(pathname);

  // A wildcard already consumes the remainder — nothing to relax.
  if (patternParts.indexOf("*") !== -1) return matchPath(pattern, pathname);

  if (pathParts.length < patternParts.length) return { matched: false, params: {} };

  return matchSegments(patternParts, pathParts);
}

/**
 * Compares pattern segments against the leading path segments, collecting
 * params. Extra trailing path segments are the caller's problem to reject.
 */
function matchSegments(
  patternParts: string[],
  pathParts: string[],
): { matched: boolean; params: Record<string, string> } {
  const params: Record<string, string> = {};
  for (let i = 0; i < patternParts.length; i++) {
    const p = patternParts[i]!;
    const v = pathParts[i]!;
    if (p.startsWith(":")) {
      // Empty segment (e.g. trailing slash) must not match a param slot.
      if (!v) return { matched: false, params: {} };
      params[p.slice(1)] = decodeSegment(v);
    } else if (p !== v) {
      return { matched: false, params: {} };
    }
  }
  return { matched: true, params };
}

// ─── pathnameOf ───────────────────────────────────────────────────────────────

/**
 * The pathname half of a navigation target — what `RouterState.path` holds and
 * what every matcher consumes.
 *
 * "/editor"          → "/editor"
 * "/editor?draft=7"  → "/editor"
 * "/editor#top"      → "/editor"
 *
 * The query and fragment are deliberately not returned. The store reads the
 * query back off the address bar once the target has been pushed, and the
 * router does not track fragments at all; both survive in the URL because the
 * *full* target string is what gets pushed, not this pathname.
 */
export function pathnameOf(to: string): string {
  const cut = to.search(/[?#]/);
  return cut === -1 ? to : to.slice(0, cut);
}

// ─── buildPath ────────────────────────────────────────────────────────────────

export function buildPath(pattern: string, params: Record<string, string>): string {
  const path = pattern.replace(/:([a-zA-Z_][a-zA-Z0-9_]*)/g, (_, key: string) => {
    const value = params[key];
    if (value === undefined) return `:${key}`;
    // Encoded so a value cannot restructure the URL it is substituted into:
    // an id of "1/edit" is one segment, not two, and "x?admin=true" cannot
    // graft on a query string. matchPath decodes on the way back out, so
    // useParams() still reports the original value.
    return encodeURIComponent(value);
  });
  const rest = params["*"];
  if (rest === undefined || !pattern.endsWith("/*")) return path;
  // The wildcard is the one param that spans segments, so its separators are
  // structure and only the segments between them are encoded — the mirror of
  // how matchPath reads it.
  return path.slice(0, -1) + rest.split("/").map(encodeURIComponent).join("/");
}

/**
 * Builds the internal URL of a target: params substituted, `search`
 * serialized. A `to` that already carries a query (untyped callers) keeps it,
 * and a fragment stays last.
 */
export function buildTarget(target: {
  to: string;
  params?: Record<string, string> | undefined;
  search?: SearchValues | undefined;
}): string {
  const path = buildPath(target.to, target.params ?? {});
  const search = target.search ? searchToString(target.search) : "";
  if (!search) return path;
  const hashAt = path.indexOf("#");
  const base = hashAt === -1 ? path : path.slice(0, hashAt);
  const hash = hashAt === -1 ? "" : path.slice(hashAt);
  return `${base}${base.includes("?") ? "&" : "?"}${search}${hash}`;
}

// ─── specificity ──────────────────────────────────────────────────────────────

/**
 * Returns a specificity score for a route pattern.
 * Higher score = matched with higher priority.
 *
 * Static segment:       100 pts
 * Parametric segment:    10 pts
 * Wildcard segment:      -1 pt  (wildcards always lose to exact/parametric patterns)
 *
 * Using -1 for wildcards ensures that "/" (score 0) beats "/*" (score -1),
 * and "/settings" (100) beats "/*" (-1) even though both have different segment counts.
 */
export function specificity(pattern: string): number {
  const parts = splitPath(pattern);
  let score = 0;
  for (const part of parts) {
    if (part === "*") {
      score -= 1;
    } else if (part.startsWith(":")) {
      score += 10;
    } else {
      score += 100;
    }
  }
  return score;
}
