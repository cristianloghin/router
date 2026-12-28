import type React from "react";
import type { WorkspaceDescriptor } from "../workspaces/types";
import type { ConfirmLeaveProps } from "./unsaved";
import type {
  InferQueryState,
  QueryParamSchema,
  SchemaFor,
  SearchInput,
  SearchValues,
} from "../utils/params";

// ─── ExtractParams ────────────────────────────────────────────────────────────

/** Union of the param names in a path pattern; `never` when it has none. */
type ParamName<T extends string> =
  T extends `${infer Head}/${infer Rest}` ? ParamName<Head> | ParamName<Rest>
  : T extends `:${infer Param}` ? Param
  : T extends "*" ? "*"
  : never;

/**
 * Extracts the params of a path pattern into a typed Record.
 *
 * "/camera/:id"       → { id: string }
 * "/a/:x/b/:y"        → { x: string; y: string }
 * "/files/*"          → { "*": string }
 * "/settings/profile" → Record<string, never>
 */
export type ExtractParams<T extends string> =
  [ParamName<T>] extends [never]
    ? Record<string, never>
    : { [K in ParamName<T>]: string };

// ─── Route definition ─────────────────────────────────────────────────────────

export interface RouteComponentProps<TParams extends Record<string, string>> {
  params: TParams;
  outlet: React.ReactNode;
}

export interface RouteErrorProps {
  error: Error;
  reset: () => void;
  path: string;
}

/** The `query` prop, present only when the route declares a schema. */
type QueryProp<TQuery> = TQuery extends QueryParamSchema
  ? { query: InferQueryState<TQuery> }
  : unknown;

/**
 * Props of a route component, typed from the route's path and — when it
 * declares one — its query schema:
 *
 * ```tsx
 * const searchQuery = defineQuery({ q: { type: "string" } });
 * function Search({ query }: RouteProps<"/search", typeof searchQuery>) { … }
 * ```
 *
 * Takes the schema rather than looking it up by path: a component typed
 * through `Register` would read the map it is part of, which is circular.
 */
export type RouteProps<TPath extends string, TQuery = undefined> =
  RouteComponentProps<ExtractParams<TPath>> & QueryProp<TQuery>;

/**
 * Any component that can be given TProps — function, class, lazy, memo or
 * the output of a higher-order component. Used instead of `ComponentType` to
 * check a map, because that is invariant for classes: it would refuse one
 * that ignores a prop it is offered.
 *
 * Exactly one member has a call signature, on purpose. Adding another (such
 * as `LazyExoticComponent`, which already fits the first) leaves inline
 * components without a contextual type.
 */
type RouteComponent<TProps> =
  | ((props: TProps) => ReturnType<React.FunctionComponent>)
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  | (new (props: TProps) => React.Component<any, any>);

interface RouteDefinitionBase<TPath extends string, TComponent> {
  component: TComponent;
  index?: React.ComponentType;
  loading?: React.ComponentType | React.ReactNode;
  error?: React.ComponentType<RouteErrorProps>;
  guard?: (
    params: ExtractParams<TPath>,
    context: NavigationContext,
  ) => boolean | string | Promise<boolean | string>;
  /**
   * The dialog shown before leaving this route, or one nested in it, with
   * unsaved changes. The nearest one wins, then `config.confirmLeave`.
   */
  confirmLeave?: React.ComponentType<ConfirmLeaveProps>;
  parent?: null;
  redirect?: never;
}

/** A route that renders a component. */
export interface RouteDefinition<TPath extends string = string, TQuery = undefined>
  extends RouteDefinitionBase<TPath, React.ComponentType<RouteProps<TPath, TQuery>>> {
  /** Types and delivers the component's `query` prop, and links' `search`. */
  query?: QueryParamSchema;
}

/** A route that renders nothing and leads somewhere else. */
export interface RedirectDefinition<TPath extends string = string, TTarget = RedirectTarget> {
  redirect: TTarget | ((params: ExtractParams<TPath>) => TTarget);
  component?: never;
  guard?: never;
  query?: never;
  confirmLeave?: never;
  parent?: never;
}

/** A redirect target as the runtime sees it: a path, or a route key plus values. */
export type RedirectTarget =
  | string
  | { to: string; params?: Record<string, string>; search?: SearchValues };

/** The props a definition's component takes. */
type PropsOf<TDefinition> = TDefinition extends { component: RouteComponent<infer P> }
  ? P
  : never;

/**
 * What the component's `query` prop asks of the route's `query` schema. No
 * such prop, or `never` (an unannotated inline component): nothing.
 */
type QueryRequirement<TProps> = TProps extends { query: infer TState }
  ? [TState] extends [never]
    ? { query?: QueryParamSchema }
    : { query: SchemaFor<TState> }
  : { query?: QueryParamSchema };

/** The `search` a target may carry: the target route's own query, or nothing. */
type TargetSearch<TDefinition> = TDefinition extends { query: infer Q extends QueryParamSchema }
  ? { search?: SearchInput<Q> }
  : { search?: never };

/**
 * A target checked against the keys of the map it is written in: a route key,
 * or `{ to, params, search }`. Params are required exactly when the route has
 * some. Deliberately not `link()`, which resolves through `Register` — inside
 * the map being registered that is circular, and the map collapses to `any`.
 */
type OwnTarget<TMap> = string extends keyof TMap
  ? RedirectTarget // a loosely typed map has no keys to check against
  : {
      [P in keyof TMap & string]: [ParamName<P>] extends [never]
        ? P | ({ to: P; params?: never } & TargetSearch<TMap[P]>)
        : { to: P; params: ExtractParams<P> } & TargetSearch<TMap[P]>;
    }[keyof TMap & string];

/**
 * The shape `defineRoutes` requires of one entry, given its key and its map.
 *
 * The check on `query` runs from the component to the schema, and it has to:
 * were the component's props computed from TDefinition's own `query`, typing
 * an inline component would need the map's type before it is inferred.
 * TypeScript then settles for `{}` — silently, and every typed link goes with
 * it. So the component's `query` is `never` here, which any component
 * accepts and an inline one cannot read by accident.
 */
export type RouteDefinitionFor<TPath extends string, TDefinition, TMap> =
  TDefinition extends { redirect: unknown }
    ? RedirectDefinition<TPath, OwnTarget<TMap>>
    : RouteDefinitionBase<
        TPath,
        RouteComponent<RouteComponentProps<ExtractParams<TPath>> & { query: never }>
      > &
        QueryRequirement<PropsOf<TDefinition>>;

/**
 * A route map as the runtime sees it. A map from `defineRoutes` is typed more
 * precisely than this and is *not* assignable to it (its components take
 * narrower props than `RouteDefinition<string>` promises), so consumers accept
 * `Record<string, unknown>` and leave the checking to `defineRoutes`.
 */
export type RawRouteMap = Record<string, RouteDefinition | RedirectDefinition>;

// The frozen validated route map.
export type RouteMap<TMap extends Record<string, unknown> = RawRouteMap> = Readonly<TMap>;

// ─── Navigation ───────────────────────────────────────────────────────────────

export interface NavigationContext {
  path: string;
  params: Record<string, string>;
  searchParams: URLSearchParams;
  inWorkspace: boolean;
  currentWorkspace: WorkspaceDescriptor | null;
}

export interface NavigateOptions {
  replace?: boolean;
  state?: Record<string, unknown>;
  params?: Record<string, string>;
}

// ─── Register (compile-time route typing, spec §4.2/§4.11) ───────────────────

export type { Register } from "../register";
import type { Register } from "../register";

/** The app's registered route map, or the loose RouteMap when unregistered. */
export type RegisteredRoutes = Register extends { routes: infer R } ? R : RouteMap;

/** Union of registered route keys; plain `string` when unregistered. */
export type RoutePath = Register extends { routes: infer R }
  ? keyof R & string
  : string;

/**
 * Variadic argument tuple for navigate(): routes without params take optional
 * options; routes with params require `options.params` (spec §4.2).
 */
export type NavigateArgs<TPath extends string> =
  ExtractParams<TPath> extends Record<string, never>
    ? [options?: NavigateOptions]
    : [options: Omit<NavigateOptions, "params"> & { params: ExtractParams<TPath> }];

/** Variadic argument tuple for buildPath(). */
export type BuildPathArgs<TPath extends string> =
  ExtractParams<TPath> extends Record<string, never>
    ? [params?: Record<string, string>]
    : [params: ExtractParams<TPath>];

/**
 * The `params` prop for `<Link>`: forbidden for param-less routes, required
 * for parametric routes (spec §4.11).
 */
export type LinkParamsProp<TPath extends string> =
  ExtractParams<TPath> extends Record<string, never>
    ? { params?: Record<string, string> }
    : { params: ExtractParams<TPath> };

/**
 * The `search` of a link to TPath: the route's own `query` schema with every
 * key optional. A registered route that declares no `query` takes none; with
 * no routes registered, anything serializable goes.
 */
export type LinkSearch<TPath extends string> = Register extends { routes: infer R }
  ? TPath extends keyof R
    ? R[TPath] extends { query: infer Q extends QueryParamSchema }
      ? SearchInput<Q>
      : never
    : never
  : SearchValues;

/** Options of `link()`, `useLink()`: what `<Link>` takes as props. */
export type LinkOptions<TPath extends string> = {
  search?: LinkSearch<TPath>;
  replace?: boolean;
  state?: Record<string, unknown>;
} & LinkParamsProp<TPath>;

/**
 * Argument tuple for `link()` and `useLink()`: options are required exactly
 * when the route has params. Distributes over TPath so that an unknown route
 * is reported as such; without that TypeScript complains about the argument
 * count instead.
 */
export type LinkArgs<TPath extends string> = TPath extends unknown
  ? [ParamName<TPath>] extends [never]
    ? [options?: LinkOptions<TPath>]
    : [options: LinkOptions<TPath>]
  : never;

/** Registered routes without params — the ones a bare key can name. */
export type StaticRoutePath = Register extends { routes: infer R }
  ? { [P in keyof R & string]: [ParamName<P>] extends [never] ? P : never }[keyof R & string]
  : string;

declare const linkBrand: unique symbol;

/**
 * A link as a value, built by `link()`. The brand is type-only: it is what
 * keeps `go({ to: "/typo" })` from compiling.
 */
export interface LinkValue<TPath extends string = string> {
  readonly to: TPath;
  readonly params?: Record<string, string>;
  readonly search?: SearchValues;
  readonly replace?: boolean;
  readonly state?: Record<string, unknown>;
  readonly [linkBrand]: true;
}

export type NavigationType =
  | "push"
  | "replace"
  | "back"
  | "workspace-open"
  | "workspace-close";

export interface NavigationEvent {
  from: string | null;
  to: string;
  type: NavigationType;
}
