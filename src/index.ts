// ─── Router ───────────────────────────────────────────────────────────────────

export { defineRoutes } from "./router/RouteRegistry";
export {
  useNavigation,
  useLocation,
  useRoute,
  useParams,
  useSearchParams,
  useQueryState,
  useMeta,
  useDirty,
  usePrompt,
} from "./router/hooks";
export { link, useLink, useBackLink } from "./router/links";
export { defineQuery } from "./utils/params";
export { notFound } from "./utils/notFound";
export { go, navigate } from "./router/RouterContext";

// ─── Workspaces ───────────────────────────────────────────────────────────────

export { defineWorkspaces } from "./workspaces/defineWorkspaces";
export {
  useWorkspaces,
  useWorkspaceActions,
  useWorkspace,
  useWorkspaceChannel,
} from "./workspaces/hooks";
export { shallowEqual } from "./utils/shallowEqual";

// ─── Provider ─────────────────────────────────────────────────────────────────

export { AppProvider } from "./provider/AppProvider";

// ─── Components ───────────────────────────────────────────────────────────────

export { RouterView } from "./components/RouterView";
export { Link } from "./components/Link";
// Individual containers (StackContainer/SwipeContainer/TabsContainer) are
// internal — <Workspaces> selects the right one for the active adapter.
export { Workspaces } from "./components/containers/Workspaces";
export { useWorkspaceContainer } from "./components/containers/containerContext";

// ─── Types ────────────────────────────────────────────────────────────────────

export type {
  RouteDefinition,
  RedirectDefinition,
  RouteProps,
  RouteComponentProps,
  RouteErrorProps,
  RouteMap,
  NavigationEvent,
  NavigationType,
  NavigationContext,
  NavigateOptions,
  Register,
  RegisteredRoutes,
  RoutePath,
  StaticRoutePath,
  ExtractParams,
  LinkValue,
  LinkOptions,
} from "./router/types";
export type { LinkElementProps } from "./router/links";
export type { ConfirmLeaveProps, SaveUnsaved } from "./router/unsaved";
export type { UseDirtyOptions } from "./router/hooks";

export type {
  WorkspaceTemplate,
  WorkspaceDescriptor,
  WorkspaceParams,
  WorkspaceAuthRule,
  WorkspaceChannel,
  WorkspaceLifecycleContract,
  WorkspaceComponentProps,
  OpenWorkspaceInput,
  WorkspaceTemplateMap,
  AdapterType,
  AuthGateProps,
  CredentialInput,
  InferSchemaParams,
  InferParams,
  RegisteredWorkspaces,
  TypedWorkspaceDescriptor,
  WorkspaceUnion,
} from "./workspaces/types";
export { WorkspaceError } from "./workspaces/types";
export type { WorkspacesSnapshot } from "./workspaces/hooks";

export type { AppProviderProps, AppConfig } from "./provider/AppProvider";
export type { RouterViewProps } from "./components/RouterView";
export type { LinkProps } from "./components/Link";
export type { WorkspacesProps } from "./components/containers/Workspaces";
export type { RenderWorkspace } from "./components/containers/containerContext";
export type { QueryParamSchema, QueryParamDescriptor } from "./utils/params";
