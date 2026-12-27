/** Shape stored in window.history.state when a workspace URL is pushed. */
interface WorkspaceHistoryState {
  origin: string;
  workspaceId: string;
}

function isWorkspaceState(v: unknown): v is WorkspaceHistoryState {
  return (
    typeof v === "object" &&
    v !== null &&
    typeof (v as Record<string, unknown>)["origin"] === "string" &&
    typeof (v as Record<string, unknown>)["workspaceId"] === "string"
  );
}

// ─── history.state index ──────────────────────────────────────────────────────

/**
 * Key under which the router stamps its cursor onto each history entry.
 *
 * popstate says *that* the user moved but not which way, and the browser
 * exposes no position. Carrying the cursor on the entry itself makes the
 * direction readable: compare the arriving entry's index with the one the
 * router thinks it is on.
 *
 * Namespaced because `navigate(to, { state })` writes app state onto the same
 * object; the two are merged, and this key is the only part the router owns.
 */
export const HISTORY_INDEX_KEY = "__mksRouterIndex";

/** Merges the router's cursor into an app-supplied history state object. */
export function withHistoryIndex(
  state: Record<string, unknown> | null | undefined,
  index: number,
): Record<string, unknown> {
  return { ...(state ?? {}), [HISTORY_INDEX_KEY]: index };
}

/**
 * Reads the cursor off the current history entry, or null when the entry
 * predates the router (the launch entry, or one pushed by something else).
 */
export function readHistoryIndex(): number | null {
  const state = window.history.state;
  if (typeof state !== "object" || state === null) return null;
  const value = (state as Record<string, unknown>)[HISTORY_INDEX_KEY];
  return typeof value === "number" ? value : null;
}

// ─── HistoryStack ─────────────────────────────────────────────────────────────

interface HistoryEntry {
  path: string;
  /** The entry's query as the address bar shows it: "?q=x", or "". */
  search: string;
}

/**
 * Session-scoped mirror of the browser's history, sitting alongside
 * window.history. It is the source of truth for canGoBack and for the path
 * back() returns to.
 *
 * Modelled as entries + a cursor rather than a push/pop stack, because the
 * browser's back and forward buttons move a cursor — they do not pop. A stack
 * can only be walked one way, so a forward move after a back had nowhere to
 * read from, and going back left the stack unchanged (roadmap P3).
 *
 * `entries[index]` is the entry currently showing. Not persisted across
 * reloads: a fresh page seeds a fresh cursor at 0.
 */
export class HistoryStack {
  private entries: HistoryEntry[] = [];
  private index = 0;

  /** Cursor position. Mirrors the index stamped on the current entry. */
  get currentIndex(): number {
    return this.index;
  }

  get canGoBack(): boolean {
    return this.index > 0;
  }

  /** The entry currently showing; while a workspace is open, the one it covers. */
  get current(): Readonly<HistoryEntry> | undefined {
    return this.entries[this.index];
  }

  /** Installs the launch entry. */
  seed(path: string, search = ""): void {
    this.entries = [{ path, search }];
    this.index = 0;
  }

  /** Advances the cursor onto a new entry, discarding any forward entries. */
  push(path: string): void {
    this.index += 1;
    this.entries.length = this.index;
    this.entries[this.index] = { path, search: "" };
  }

  /** Relabels the current entry, leaving the cursor and depth alone. */
  replace(path: string): void {
    this.entries[this.index] = { path, search: "" };
  }

  /**
   * Records the current entry's query. Separate from push/replace because the
   * query is read back off the address bar, once the entry is in place.
   */
  setSearch(search: string): void {
    const entry = this.entries[this.index];
    if (entry) entry.search = search;
  }

  /** The path one step back, or undefined at the start of the session. */
  peekBack(): string | undefined {
    return this.previous?.path;
  }

  /** The query one step back, in the same terms as `peekBack`. */
  peekBackSearch(): string {
    return this.previous?.search ?? "";
  }

  private get previous(): HistoryEntry | undefined {
    return this.index > 0 ? this.entries[this.index - 1] : undefined;
  }

  /**
   * Adopts a cursor position reported by a popstate. Clamped at 0: an entry
   * carrying no index (one the router never stamped) reads as the start of
   * the session.
   *
   * `arrived` is what the address bar shows there. When it is not what the
   * stack has on record — a reload reseeds at 0 while the browser keeps its
   * older, higher-numbered entries — the record describes some other stretch
   * of history, so everything but the arriving entry is dropped. `peekBack`
   * then answers "unknown" instead of naming the wrong page.
   */
  moveTo(index: number, arrived?: { path: string; search: string }): void {
    this.index = Math.max(0, index);
    if (!arrived) return;
    if (this.entries[this.index]?.path !== arrived.path) this.entries = [];
    this.entries[this.index] = { ...arrived };
  }

  clear(): void {
    this.entries = [];
    this.index = 0;
  }

  // ─── window.history.state integration ──────────────────────────────────────

  /**
   * Pushes a workspace URL into window.history, embedding the origin path and
   * workspaceId in the history state for later retrieval by close().
   */
  pushWorkspaceEntry(workspaceId: string, originPath: string): void {
    const state: WorkspaceHistoryState = { origin: originPath, workspaceId };
    window.history.pushState(state, "");
  }

  /** Returns the origin path stored by pushWorkspaceEntry, or null. */
  readWorkspaceOrigin(): string | null {
    const state = window.history.state;
    return isWorkspaceState(state) ? state.origin : null;
  }

  /** Returns the workspaceId stored by pushWorkspaceEntry, or null. */
  readWorkspaceId(): string | null {
    const state = window.history.state;
    return isWorkspaceState(state) ? state.workspaceId : null;
  }
}
