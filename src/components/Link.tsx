import React from "react";
import { useRouterStore } from "../router/context";
import { useSyncExternalStore } from "react";
import { useLinkTarget, type LinkTarget } from "../router/links";
import { matchPath, pathnameOf } from "../router/matcher";
import type { LinkParamsProp, LinkSearch, RoutePath } from "../router/types";

// ─── Types ────────────────────────────────────────────────────────────────────

interface LinkToBaseProps<TPath extends string>
  extends Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, "href"> {
  to: TPath;
  /** Query of the destination, typed by the target route's `query` schema. */
  search?: LinkSearch<TPath>;
  replace?: boolean;
  state?: Record<string, unknown>;
  children: React.ReactNode;
  activeClassName?: string;
  exactActiveClassName?: string;
  activeStyle?: React.CSSProperties;
  exactActiveStyle?: React.CSSProperties;
  href?: never;
}

/** Typed variant: route key + params enforced when routes are Registered. */
export type LinkToProps<TPath extends string = string> = LinkToBaseProps<TPath> &
  LinkParamsProp<TPath>;

interface LinkHrefProps
  extends Omit<React.AnchorHTMLAttributes<HTMLAnchorElement>, "href"> {
  href: string;
  children: React.ReactNode;
  to?: never;
}

export type LinkProps<TPath extends string = string> =
  | LinkToProps<TPath>
  | LinkHrefProps;

// ─── Link ─────────────────────────────────────────────────────────────────────

export function Link<TPath extends RoutePath = RoutePath>(
  props: LinkProps<TPath>,
): React.ReactElement {
  // Escape hatch: href-based link with no interception or active state.
  // All other anchor attributes (onClick, target, data-*, aria-*) pass through.
  if ("href" in props && props.href !== undefined) {
    const { href, children, to: _to, ...anchorProps } = props;
    // The escape hatch renders href verbatim, so a `javascript:` URL executes
    // on click — React warns about it but does not block it. Drop the
    // attribute rather than hand the browser an executable URL: the anchor
    // still renders, it just goes nowhere.
    if (isDangerousHref(href)) {
      return <a {...anchorProps}>{children}</a>;
    }
    return (
      <a href={href} {...anchorProps}>
        {children}
      </a>
    );
  }

  const {
    to,
    params,
    search,
    replace,
    state,
    children,
    className,
    activeClassName,
    exactActiveClassName,
    style,
    activeStyle,
    exactActiveStyle,
    onClick,
    href: _href,
    ...anchorProps
    // Loose on purpose: the props are checked at the call site, against a
    // TPath this body knows nothing about.
  } = props as unknown as LinkToBaseProps<string> & LinkTarget;

  const store = useRouterStore();

  const currentPath = useSyncExternalStore(
    (cb) => store.subscribe(cb),
    () => store.getSnapshot().path,
    () => store.getSnapshot().path,
  );

  const link = useLinkTarget({ to, params, search, replace, state });

  // Determine active state. `currentPath` is pathname-only, so a `to` carrying
  // a query ("/search?q=x") has to shed it before matching — the query is part
  // of the destination, not part of which route is active.
  const toPathname = pathnameOf(to);
  const { matched } = matchPath(toPathname, currentPath);
  // Ancestor match: current path starts with this route (at segment boundary)
  const isAncestor = !matched && isSegmentAncestor(toPathname, currentPath);
  const isActive = matched || isAncestor;
  const isExact = matched;

  // Merge class names
  const computedClassName = [
    className,
    isActive ? activeClassName : undefined,
    isExact ? exactActiveClassName : undefined,
  ]
    .filter(Boolean)
    .join(" ") || undefined;

  // Merge styles
  const computedStyle: React.CSSProperties = {
    ...style,
    ...(isActive ? activeStyle : undefined),
    ...(isExact ? exactActiveStyle : undefined),
  };

  const handleClick = (e: React.MouseEvent<HTMLAnchorElement>) => {
    // User's handler runs first; preventDefault() there opts out of router
    // navigation (mirrors native anchor semantics).
    onClick?.(e);
    link.onClick(e);
  };

  // Only the parts an anchor needs: role, focus and the emulated clicks that
  // useLink adds for other elements are native here.
  return (
    <a
      aria-current={link["aria-current"]}
      {...anchorProps}
      href={link.href}
      className={computedClassName}
      style={Object.keys(computedStyle).length > 0 ? computedStyle : undefined}
      onClick={handleClick}
    >
      {children}
    </a>
  );
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

/**
 * True for hrefs whose scheme executes rather than navigates.
 *
 * Tested against a normalised copy: browsers ignore leading whitespace and
 * strip TAB/LF/CR from *inside* a scheme, so "java\nscript:alert(1)" runs
 * just as well as the plain form. Stripping every C0 control and space before
 * the prefix test closes both. Only the prefix is examined, so a legitimate
 * URL that happens to contain "data:" later on is unaffected.
 */
function isDangerousHref(href: string): boolean {
  const normalized = href.replace(/[\u0000-\u0020]/g, "").toLowerCase();
  return normalized.startsWith("javascript:") || normalized.startsWith("data:");
}

function isSegmentAncestor(pattern: string, currentPath: string): boolean {
  if (pattern === "/") return currentPath !== "/" && currentPath.startsWith("/");
  if (!currentPath.startsWith(pattern)) return false;
  const charAfter = currentPath[pattern.length];
  return charAfter === "/";
}
