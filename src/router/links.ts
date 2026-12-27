import { useCallback, useMemo, useSyncExternalStore } from "react";
import type React from "react";
import { useRouterStore } from "./context";
import { buildTarget, matchPath, pathnameOf } from "./matcher";
import type { RouterState } from "./RouterContext";
import type { LinkArgs, LinkValue, RoutePath, StaticRoutePath } from "./types";
import type { SearchValues } from "../utils/params";

// ─── link ─────────────────────────────────────────────────────────────────────

/** A target as the runtime sees it — `LinkValue` and `<Link>`'s props both fit. */
export interface LinkTarget {
  readonly to: string;
  readonly params?: Record<string, string> | undefined;
  readonly search?: SearchValues | undefined;
  readonly replace?: boolean | undefined;
  readonly state?: Record<string, unknown> | undefined;
}

/**
 * Builds a link as a value: typed, inert, and usable outside React. Hand it to
 * `go()`, or to `useBackLink` as a fallback.
 *
 * Not for use inside `defineRoutes` — it is typed from the registered map, so
 * the map would depend on itself. Targets there are plain values.
 */
export function link<TPath extends RoutePath>(
  to: TPath,
  ...args: LinkArgs<TPath>
): LinkValue<TPath> {
  return { to, ...(args[0] as Omit<LinkTarget, "to"> | undefined) } as LinkValue<TPath>;
}

// ─── Element props ────────────────────────────────────────────────────────────

/** Props that turn any element into a link. Spread them on it. */
export interface LinkElementProps {
  href: string;
  role: "link";
  tabIndex: 0;
  /** "page" while the current URL is the one this link leads to. */
  "aria-current": "page" | undefined;
  onClick: (e: React.MouseEvent) => void;
  onAuxClick: (e: React.MouseEvent) => void;
  onMouseDown: (e: React.MouseEvent) => void;
  onKeyDown: (e: React.KeyboardEvent) => void;
}

/**
 * Controls that act on their own when clicked. HTML forbids them inside an
 * `<a>`, but a row or card holds them all the time — a checkbox, a delete
 * button — and using one must not also follow the row.
 */
const CONTROLS =
  'a[href],button,input,select,textarea,label,summary,audio[controls],video[controls],' +
  '[contenteditable],[tabindex]:not([tabindex="-1"])';

function isMeantForNestedControl(e: React.MouseEvent): boolean {
  const control = (e.target as Element).closest(CONTROLS);
  return control !== null && control !== e.currentTarget && e.currentTarget.contains(control);
}

/**
 * React bubbles events out of portals too: a click in a dialog opened from a
 * row reaches the row without having happened inside it.
 */
function isFromPortal(e: React.MouseEvent): boolean {
  return !e.currentTarget.contains(e.target as Node);
}

/**
 * Dragging across a row to copy its text ends in a click on the row. A plain
 * click never does this: pressing the button clears any earlier selection.
 */
function isSelectingText(e: React.MouseEvent): boolean {
  const selection = window.getSelection();
  if (selection === null || selection.isCollapsed) return false;
  return selection.getRangeAt(0).intersectsNode(e.currentTarget);
}

/** True when the browser, not the router, should handle this anchor click. */
function isForBrowser(e: React.MouseEvent): boolean {
  if (e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return true;
  const target = e.currentTarget.getAttribute("target");
  return (target !== null && target !== "" && target !== "_self") ||
    e.currentTarget.hasAttribute("download");
}

/**
 * One set of props for every element. An `<a>` gets only what the browser
 * lacks — client-side navigation on a plain click — and keeps native
 * behaviour for the rest. Anything else has the native behaviour emulated:
 * new tab on middle- and modifier-click, focus, and Enter. What cannot be
 * emulated is the context menu's "Open in new tab" and the URL preview.
 *
 * The element is identified per event, from `currentTarget`, because the hook
 * cannot know what its result will be spread on.
 */
function linkElementProps(
  href: string,
  isCurrent: boolean,
  activate: () => void,
): LinkElementProps {
  const openInNewTab = () => { window.open(href, "_blank", "noopener"); };
  const isAnchor = (e: React.SyntheticEvent) => e.currentTarget.tagName === "A";

  return {
    href,
    role: "link",
    tabIndex: 0,
    "aria-current": isCurrent ? "page" : undefined,

    onClick(e) {
      if (e.defaultPrevented || isFromPortal(e)) return;
      if (isAnchor(e)) {
        if (isForBrowser(e)) return;
        e.preventDefault();
        activate();
        return;
      }
      if (e.altKey || isMeantForNestedControl(e)) return;
      e.preventDefault(); // a <button> in a form would submit it
      if (e.metaKey || e.ctrlKey || e.shiftKey) openInNewTab();
      else if (!isSelectingText(e)) activate();
    },

    onAuxClick(e) {
      if (e.button !== 1 || e.defaultPrevented || isAnchor(e)) return;
      if (isFromPortal(e) || isMeantForNestedControl(e)) return;
      e.preventDefault();
      openInNewTab();
    },

    // Middle-press starts autoscroll on anything that is not a real link,
    // which would swallow the click that follows.
    onMouseDown(e) {
      if (e.button !== 1 || isAnchor(e)) return;
      if (!isFromPortal(e) && !isMeantForNestedControl(e)) e.preventDefault();
    },

    onKeyDown(e) {
      if (e.key !== "Enter" || e.altKey || e.defaultPrevented) return;
      // Enter on a control inside the element is that control's.
      if (e.target !== e.currentTarget) return;
      // These turn Enter into a click by themselves.
      if (/^(A|BUTTON|INPUT|SUMMARY)$/.test(e.currentTarget.tagName)) return;
      e.preventDefault();
      if (e.metaKey || e.ctrlKey || e.shiftKey) openInNewTab();
      else activate();
    },
  };
}

// ─── useLink ──────────────────────────────────────────────────────────────────

/**
 * Whether the URL is the one the target leads to: same route, same params,
 * and every query key the target names holding the value it names. Params are compared decoded, since
 * the address bar and `buildPath` may encode one value differently.
 */
function isCurrentTarget(target: LinkTarget, state: RouterState): boolean {
  const { matched, params } = matchPath(pathnameOf(target.to), state.path);
  if (!matched) return false;
  for (const [key, value] of Object.entries(target.params ?? {})) {
    if (key in params && params[key] !== String(value)) return false;
  }
  for (const [key, value] of Object.entries(target.search ?? {})) {
    // `undefined` names the key to say it is absent: an "All" filter.
    const wanted = value === undefined ? [] : [value].flat().map(String);
    const actual = state.searchParams.getAll(key);
    if (wanted.length !== actual.length || wanted.some((v, i) => v !== actual[i])) return false;
  }
  return true;
}

/** `useLink` without the typed signature; `<Link>` is built on it too. */
export function useLinkTarget(target: LinkTarget): LinkElementProps {
  const store = useRouterStore();
  const isCurrent = useSyncExternalStore(
    useCallback((cb: () => void) => store.subscribe(cb), [store]),
    () => isCurrentTarget(target, store.getSnapshot()),
    () => isCurrentTarget(target, store.getSnapshot()),
  );

  // Two forms of one URL. `url` is internal — store.navigate() works in the
  // base-free domain. `href` is external, because it is what the browser
  // itself reads: middle-click, "copy link address", the hover preview.
  const url = buildTarget(target);
  const { replace, state } = target;
  return useMemo(
    () =>
      linkElementProps(store.toExternal(url), isCurrent, () => {
        store.navigate(url, {
          ...(replace !== undefined ? { replace } : {}),
          ...(state !== undefined ? { state } : {}),
        });
      }),
    [store, url, isCurrent, replace, state],
  );
}

/**
 * Makes any element a link to a route: spread the result on it.
 *
 * ```tsx
 * const link = useLink("/walls/:id", { params: { id: wall.id } });
 * return <tr {...link}>…</tr>;
 * ```
 *
 * Prefer a real `<a>` or `<Link>` where the layout allows: only those get the
 * browser's own "Open in new tab" menu and URL preview.
 */
export function useLink<TPath extends RoutePath>(
  to: TPath,
  ...args: LinkArgs<TPath>
): LinkElementProps {
  return useLinkTarget({ to, ...(args[0] as Omit<LinkTarget, "to"> | undefined) });
}

// ─── useBackLink ──────────────────────────────────────────────────────────────

/**
 * A Back control that is a real link. Its `href` is the previous entry, query
 * included, and a click goes back to it — the forward button still works. With
 * nothing to go back to (a deep link, a fresh tab) it leads to `fallback`,
 * *replacing* the current entry: a Back control should not add history.
 */
export function useBackLink({
  fallback,
}: {
  fallback: StaticRoutePath | LinkValue;
}): LinkElementProps {
  const store = useRouterStore();
  const previousUrl = useSyncExternalStore(
    useCallback((cb: () => void) => store.subscribe(cb), [store]),
    () => store.peekBackUrl(),
    () => store.peekBackUrl(),
  );

  const target: LinkTarget = typeof fallback === "string" ? { to: fallback } : fallback;
  const fallbackUrl = buildTarget(target);
  const { replace = true, state } = target;
  return useMemo(
    () =>
      linkElementProps(store.toExternal(previousUrl ?? fallbackUrl), false, () => {
        if (store.getSnapshot().canGoBack) store.back();
        else store.navigate(fallbackUrl, { replace, ...(state !== undefined ? { state } : {}) });
      }),
    [store, previousUrl, fallbackUrl, replace, state],
  );
}
