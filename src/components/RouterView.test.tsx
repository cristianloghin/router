import { describe, it, expect, vi, beforeEach } from "vitest";
import { render, screen, waitFor, act } from "@testing-library/react";
import React, { lazy } from "react";
import { RouterView } from "./RouterView";
import { RouterTestProvider } from "../test-utils/RouterTestProvider";
import { defineRoutes } from "../router/RouteRegistry";
import type { RawRouteMap } from "../router/types";
import { RouterStore } from "../router/RouterContext";
import { RouterStoreContext } from "../router/context";
import { RouteRegistryContext } from "../router/registryContext";
import { RouteRegistry } from "../router/RouteRegistry";
import { notFound } from "../utils/notFound";
import { useParams } from "../router/hooks";

// ─── Stub components ──────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Dashboard: React.ComponentType<any> = ({ outlet }) => <div>Dashboard{outlet}</div>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Settings: React.ComponentType<any> = ({ outlet }) => (
  <div>Settings<div data-testid="outlet">{outlet}</div></div>
);
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Profile: React.ComponentType<any> = ({ outlet }) => <div>Profile{outlet}</div>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const Security: React.ComponentType<any> = ({ outlet }) => <div>Security{outlet}</div>;
const SettingsIndex = () => <div>SettingsIndex</div>;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const CameraDetail: React.ComponentType<any> = ({ params }) => <div>Camera:{params.id}</div>;
// Reads its params through the hook rather than the prop.
const CameraByHook = () => {
  const { id } = useParams("/hooked/:id");
  if (id === undefined) throw new Error("useParams lost the rendered route's params");
  return <div>Hooked:{id}</div>;
};
// A lazy route that never resolves: the previous route stays on screen for
// as long as the test wants.
const NeverLoads = lazy(() => new Promise<{ default: React.ComponentType }>(() => {}));
const NotFoundRoute = ({ path }: { path: string }) => <div>404:{path}</div>;

// ─── Routes ───────────────────────────────────────────────────────────────────

const routes = defineRoutes({
  "/":                  { component: Dashboard },
  "/settings":          { component: Settings, index: SettingsIndex },
  "/settings/profile":  { component: Profile },
  "/settings/security": { component: Security },
  "/camera/:id":        { component: CameraDetail },
  "/hooked/:id":        { component: CameraByHook },
  "/slow":              { component: NeverLoads },
});

function Wrapper({ path, children }: { path: string; children: React.ReactNode }) {
  return (
    <RouterTestProvider routes={routes} initialPath={path}>
      {children}
    </RouterTestProvider>
  );
}

// ─── Basic rendering ──────────────────────────────────────────────────────────

describe("RouterView: basic rendering", () => {
  it("renders the matched route for /", () => {
    render(<RouterView />, { wrapper: ({ children }) => <Wrapper path="/">{children}</Wrapper> });
    expect(screen.getByText(/Dashboard/)).toBeInTheDocument();
  });

  it("renders /settings and shows the index as outlet", () => {
    render(<RouterView />, { wrapper: ({ children }) => <Wrapper path="/settings">{children}</Wrapper> });
    // The Settings component wraps an outlet; "SettingsIndex" is rendered inside it.
    expect(screen.getByTestId("outlet")).toBeInTheDocument();
    expect(screen.getByText("SettingsIndex")).toBeInTheDocument();
  });

  it("renders /settings/profile nested inside Settings", () => {
    render(<RouterView />, { wrapper: ({ children }) => <Wrapper path="/settings/profile">{children}</Wrapper> });
    expect(screen.getByText(/Settings/)).toBeInTheDocument();
    expect(screen.getByText(/Profile/)).toBeInTheDocument();
  });

  it("renders /settings/security nested inside Settings", () => {
    render(<RouterView />, { wrapper: ({ children }) => <Wrapper path="/settings/security">{children}</Wrapper> });
    expect(screen.getByText(/Settings/)).toBeInTheDocument();
    expect(screen.getByText(/Security/)).toBeInTheDocument();
  });

  it("renders the fallback for an unknown path", () => {
    render(
      <RouterView fallback={NotFoundRoute} />,
      { wrapper: ({ children }) => <Wrapper path="/unknown">{children}</Wrapper> },
    );
    expect(screen.getByText("404:/unknown")).toBeInTheDocument();
  });

  it("renders nothing for an unknown path when no fallback is provided", () => {
    const { container } = render(
      <RouterView />,
      { wrapper: ({ children }) => <Wrapper path="/unknown">{children}</Wrapper> },
    );
    // The container div is always rendered; its inner content should be empty
    expect(container.querySelector("div")!.textContent).toBe("");
  });
});

// ─── Index component ──────────────────────────────────────────────────────────

describe("RouterView: index component", () => {
  it("renders index as outlet when path exactly matches parent with index declared", () => {
    render(<RouterView />, { wrapper: ({ children }) => <Wrapper path="/settings">{children}</Wrapper> });
    expect(screen.getByText("SettingsIndex")).toBeInTheDocument();
  });

  it("does not render index when a child route is matched", () => {
    render(<RouterView />, { wrapper: ({ children }) => <Wrapper path="/settings/profile">{children}</Wrapper> });
    expect(screen.queryByText("SettingsIndex")).toBeNull();
    expect(screen.getByText(/Profile/)).toBeInTheDocument();
  });
});

// ─── Parametric routes ────────────────────────────────────────────────────────

describe("RouterView: parametric routes", () => {
  it("passes extracted params to the component", () => {
    render(
      <RouterView />,
      { wrapper: ({ children }) => <Wrapper path="/camera/cam-7">{children}</Wrapper> },
    );
    expect(screen.getByText("Camera:cam-7")).toBeInTheDocument();
  });
});

describe("RouterView: params through useParams", () => {
  it("a route reading useParams sees its own params", () => {
    render(
      <RouterView />,
      { wrapper: ({ children }) => <Wrapper path="/hooked/cam-1">{children}</Wrapper> },
    );
    expect(screen.getByText("Hooked:cam-1")).toBeInTheDocument();
  });

  it("follows the params when the same route is navigated to a new value", () => {
    let store!: RouterStore;
    const Grab = () => { store = React.useContext(RouterStoreContext)!; return null; };
    render(
      <><Grab /><RouterView /></>,
      { wrapper: ({ children }) => <Wrapper path="/hooked/cam-1">{children}</Wrapper> },
    );
    act(() => { store.navigate("/hooked/cam-2"); });
    return waitFor(() => expect(screen.getByText("Hooked:cam-2")).toBeInTheDocument());
  });

  it("keeps the previous route's params while the next route is still loading", async () => {
    // Regression: the store already holds /slow, but the camera route is still
    // on screen through the transition — its useParams must not come back empty.
    let store!: RouterStore;
    const Grab = () => { store = React.useContext(RouterStoreContext)!; return null; };
    render(
      <><Grab /><RouterView /></>,
      { wrapper: ({ children }) => <Wrapper path="/hooked/cam-1">{children}</Wrapper> },
    );
    act(() => { store.navigate("/slow"); });
    // Give the transition every chance to try and commit.
    await act(async () => { await new Promise((r) => setTimeout(r, 30)); });
    expect(store.getSnapshot().path).toBe("/slow");
    expect(screen.getByText("Hooked:cam-1")).toBeInTheDocument();
  });
});

// ─── Error boundary per route ─────────────────────────────────────────────────

describe("RouterView: error boundary", () => {
  it("shows error UI when route component throws, parent layout unaffected", () => {
    const Broken = () => { throw new Error("child broke"); };
    const routesWithError = defineRoutes({
      "/settings":        { component: Settings },
      "/settings/broken": { component: Broken as never },
    });
    window.history.replaceState(null, "", "/settings/broken");
    const store = new RouterStore({});
    const registry = new RouteRegistry(routesWithError);
    render(
      <RouterStoreContext.Provider value={store}>
        <RouteRegistryContext.Provider value={registry}>
          <RouterView />
        </RouteRegistryContext.Provider>
      </RouterStoreContext.Provider>,
    );
    // Parent Settings layout is visible
    expect(screen.getByText(/Settings/)).toBeInTheDocument();
    // Child shows error UI (library default shows the error message)
    expect(screen.getByText(/child broke/)).toBeInTheDocument();
    store.destroy();
  });
});

// ─── notFound() from route component ─────────────────────────────────────────

describe("RouterView: notFound() sentinel", () => {
  it("renders the fallback when a route component calls notFound()", () => {
    const Missing = () => { notFound(); };
    const routesWithNotFound = defineRoutes({
      "/missing": { component: Missing as never },
    });
    window.history.replaceState(null, "", "/missing");
    const store = new RouterStore({});
    const registry = new RouteRegistry(routesWithNotFound);
    render(
      <RouterStoreContext.Provider value={store}>
        <RouteRegistryContext.Provider value={registry}>
          <RouterView fallback={NotFoundRoute} />
        </RouteRegistryContext.Provider>
      </RouterStoreContext.Provider>,
    );
    expect(screen.getByText("404:/missing")).toBeInTheDocument();
    store.destroy();
  });

  // The cases below pin the reset that clears a notFound() once its path is
  // left. The first-load case above is the one React 19 broke: there the
  // reset effect and componentDidCatch commit together and React 19 applies
  // them in the opposite order to 18. CI runs React 18, so that test only
  // guards the regression once a React 19 job exists (ROADMAP R1).

  function renderWithStore(map: RawRouteMap, at: string) {
    window.history.replaceState(null, "", at);
    const store = new RouterStore({});
    const registry = new RouteRegistry(defineRoutes(map));
    render(
      <RouterStoreContext.Provider value={store}>
        <RouteRegistryContext.Provider value={registry}>
          <RouterView fallback={NotFoundRoute} />
        </RouteRegistryContext.Provider>
      </RouterStoreContext.Provider>,
    );
    return store;
  }

  it("renders the fallback when navigating to a route that calls notFound()", async () => {
    const Missing = () => { notFound(); };
    const store = renderWithStore(
      { "/": { component: () => <div>home</div> }, "/missing": { component: Missing as never } },
      "/",
    );
    expect(screen.getByText("home")).toBeInTheDocument();
    act(() => { store.navigate("/missing"); });
    expect(await screen.findByText("404:/missing")).toBeInTheDocument();
    store.destroy();
  });

  it("clears the fallback when navigating from a notFound() route to a real one", async () => {
    const Missing = () => { notFound(); };
    const store = renderWithStore(
      { "/": { component: () => <div>home</div> }, "/missing": { component: Missing as never } },
      "/missing",
    );
    expect(screen.getByText("404:/missing")).toBeInTheDocument();
    act(() => { store.navigate("/"); });
    expect(await screen.findByText("home")).toBeInTheDocument();
    expect(screen.queryByText(/^404:/)).not.toBeInTheDocument();
    store.destroy();
  });

  it("re-renders a route that called notFound() once it is left and revisited", async () => {
    // e.g. /users/42 before user 42 exists, then again after it is created.
    let exists = false;
    const User = () => {
      if (!exists) notFound();
      return <div>user</div>;
    };
    const store = renderWithStore(
      { "/": { component: () => <div>home</div> }, "/user": { component: User } },
      "/user",
    );
    expect(screen.getByText("404:/user")).toBeInTheDocument();
    act(() => { store.navigate("/"); });
    expect(await screen.findByText("home")).toBeInTheDocument();
    exists = true;
    act(() => { store.navigate("/user"); });
    expect(await screen.findByText("user")).toBeInTheDocument();
    expect(screen.queryByText(/^404:/)).not.toBeInTheDocument();
    store.destroy();
  });
});

// ─── Scroll restoration ───────────────────────────────────────────────────────

describe("RouterView: scroll restoration", () => {
  let store: RouterStore;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let scrollSpy: any;

  beforeEach(() => {
    window.history.replaceState(null, "", "/");
    store = new RouterStore({});
    scrollSpy = vi.spyOn(window, "scrollTo").mockImplementation(() => {});
  });

  function registryFor(r: RawRouteMap) {
    return new RouteRegistry(r);
  }

  it("calls window.scrollTo(0,0) on route change when scrollRestoration='top'", () => {
    const r = defineRoutes({ "/": { component: Dashboard }, "/settings": { component: Settings } });
    const registry = registryFor(r);
    render(
      <RouterStoreContext.Provider value={store}>
        <RouteRegistryContext.Provider value={registry}>
          <RouterView scrollRestoration="top" />
        </RouteRegistryContext.Provider>
      </RouterStoreContext.Provider>,
    );
    act(() => { store.navigate("/settings"); });
    expect(scrollSpy).toHaveBeenCalledWith(0, 0);
    store.destroy();
    scrollSpy.mockRestore();
  });

  it("does not call window.scrollTo when scrollRestoration='none'", () => {
    const r = defineRoutes({ "/": { component: Dashboard }, "/settings": { component: Settings } });
    const registry = registryFor(r);
    render(
      <RouterStoreContext.Provider value={store}>
        <RouteRegistryContext.Provider value={registry}>
          <RouterView scrollRestoration="none" />
        </RouteRegistryContext.Provider>
      </RouterStoreContext.Provider>,
    );
    act(() => { store.navigate("/settings"); });
    expect(scrollSpy).not.toHaveBeenCalled();
    store.destroy();
    scrollSpy.mockRestore();
  });
});

// ─── Workspace URL passthrough ────────────────────────────────────────────────

describe("RouterView: workspace URL passthrough", () => {
  it("does not change rendered route when navigating to a workspace URL", () => {
    render(<RouterView />, { wrapper: ({ children }) => <Wrapper path="/">{children}</Wrapper> });
    expect(screen.getByText(/Dashboard/)).toBeInTheDocument();

    // Navigate to a workspace URL via the store
    const store = new RouterStore({});
    act(() => { store.navigate("/workspace/feed/uuid-1"); });

    // RouterView should still show Dashboard (route path unchanged)
    expect(screen.getByText(/Dashboard/)).toBeInTheDocument();
    store.destroy();
  });
});

// ─── Query strings on the target ──────────────────────────────────────────────

/**
 * The original defect: `navigate("/settings?tab=1")` stored the whole string as
 * `RouterState.path`, which matched no route and fell through to not-found.
 */
describe("RouterView: routes with a query string", () => {
  function renderAt(initialPath: string) {
    window.history.replaceState(null, "", initialPath);
    const store = new RouterStore({});
    const registry = new RouteRegistry(routes);
    render(
      <RouterStoreContext.Provider value={store}>
        <RouteRegistryContext.Provider value={registry}>
          <RouterView fallback={NotFoundRoute} />
        </RouteRegistryContext.Provider>
      </RouterStoreContext.Provider>,
    );
    return store;
  }

  it("renders the matched route when navigating with a query", () => {
    const store = renderAt("/");
    act(() => { store.navigate("/settings?tab=general"); });
    // Settings is the only route that renders the outlet testid.
    expect(screen.getByTestId("outlet")).toBeInTheDocument();
    expect(screen.getByText("SettingsIndex")).toBeInTheDocument();
    store.destroy();
  });

  it("renders a parametric route when navigating with a query", () => {
    const store = renderAt("/");
    act(() => { store.navigate("/camera/42?live=1"); });
    expect(screen.getByText("Camera:42")).toBeInTheDocument();
    store.destroy();
  });

  it("renders the matched route on a cold load with a query", () => {
    const store = renderAt("/settings?tab=general");
    expect(screen.getByTestId("outlet")).toBeInTheDocument();
    store.destroy();
  });

  it("still falls through to notFound for a genuinely unknown path", () => {
    const store = renderAt("/");
    act(() => { store.navigate("/nope?tab=general"); });
    expect(screen.getByText("404:/nope")).toBeInTheDocument();
    store.destroy();
  });
});
