import { defineRoutes } from "@mikrostack/router";
import { authStore } from "./authStore";
import { DraftPage } from "./drafts";
import {
  Home,
  About,
  UserDetail,
  SettingsLayout,
  SettingsIndex,
  ProfileSettings,
  SecuritySettings,
  FileExplorer,
  BrokenPage,
  AdminPanel,
  AccessDenied,
  OriginLauncher,
  QueryPlayground,
  MetaPage,
  LazyPage,
  WallsShell,
  WallsIndex,
  NewWall,
  SelectedWall,
  WallIndex,
  LiveWall,
  LiveIndex,
  CameraDetail,
  RecordingWall,
} from "./pages";
import { Camera, Cameras, cameraQuery, camerasQuery } from "./cameras";

export const routes = defineRoutes({
  "/": { component: Home },
  "/about": { component: About },
  "/users/:id": { component: UserDetail },

  // Nested routes: layout + index + children
  "/settings": { component: SettingsLayout, index: SettingsIndex },
  "/settings/profile": { component: ProfileSettings },
  "/settings/security": { component: SecuritySettings },

  // Deep nesting (roadmap item 5): four levels, an index at every level with
  // children, and a static sibling competing with a parametric one.
  "/videowalls": { component: WallsShell, index: WallsIndex },
  "/videowalls/new": { component: NewWall },
  "/videowalls/:id": { component: SelectedWall, index: WallIndex },
  "/videowalls/:id/live": { component: LiveWall, index: LiveIndex },
  "/videowalls/:id/live/:cameraId": { component: CameraDetail },
  "/videowalls/:id/recording": { component: RecordingWall },

  // Declarative navigation: typed queries, and a URL that moved
  "/cameras": { component: Cameras, query: camerasQuery },
  "/cameras/:id": { component: Camera, query: cameraQuery, parent: null },
  "/monitoring/:id": { redirect: ({ id }) => ({ to: "/cameras/:id", params: { id } }) },

  // Wildcard
  "/files/*": { component: FileExplorer },

  // Lazy component with a route-level loading fallback
  "/lazy": {
    component: LazyPage,
    loading: <div className="card">Loading lazy route…</div>,
  },

  // Per-route error boundary
  "/broken": {
    component: BrokenPage,
    error: ({ error, reset }) => (
      <div className="card">
        <h2>Route error boundary</h2>
        <p>
          Caught: <code>{error.message}</code>
        </p>
        <button onClick={reset}>reset()</button>
      </div>
    ),
  },

  // Guard: allow when logged in, otherwise redirect
  "/admin": {
    component: AdminPanel,
    guard: () => (authStore.loggedIn ? true : "/denied"),
  },
  "/denied": { component: AccessDenied },

  "/launcher": { component: OriginLauncher },

  "/query": { component: QueryPlayground },
  "/drafts/:id": { component: DraftPage },
  "/meta": { component: MetaPage },
});
