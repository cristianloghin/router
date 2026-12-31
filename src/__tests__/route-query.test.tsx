import { describe, expect, it } from "vitest";
import { act, render, screen } from "@testing-library/react";
import React from "react";
import { AppProvider } from "../provider/AppProvider";
import { RouterView } from "../components/RouterView";
import { defineRoutes } from "../router/RouteRegistry";
import { go } from "../router/RouterContext";
import { useQueryState } from "../router/hooks";
import { link } from "../router/links";
import type { RouteProps } from "../router/types";
import { defineQuery } from "../utils/params";
import { defineWorkspaces } from "../workspaces/defineWorkspaces";
import { useWorkspaceActions } from "../workspaces/hooks";

const searchQuery = defineQuery({
  q: { type: "string" },
  page: { type: "number", default: 1 },
  live: { type: "boolean", default: false },
  tags: { type: "string[]" },
});

const seen: unknown[] = [];
let mounts = 0;
let patch: (p: { q?: string }) => void;
function Search({ query }: RouteProps<"/search", typeof searchQuery>) {
  [, patch] = useQueryState(searchQuery);
  React.useEffect(() => { mounts++; }, []);
  seen.push(query);
  return <pre>{JSON.stringify(query)}</pre>;
}

let plainRenders = 0;
const Plain = () => { plainRenders++; return <p>plain</p>; };

let arrive: () => void = () => {};
const Lazy = React.lazy(() => new Promise<{ default: () => React.ReactElement }>((resolve) => {
  arrive = () => resolve({ default: () => <p>lazy page</p> });
}));

const routes = defineRoutes({
  "/": { component: Plain },
  "/search": { component: Search, query: searchQuery },
  "/lazy": { component: Lazy, query: { q: { type: "string" } } },
});

const workspaces = defineWorkspaces({
  cam: { component: Plain, defaultTitle: "Cam", schema: { id: "string" } },
});

function mount(at: string) {
  seen.length = 0; mounts = 0; plainRenders = 0;
  window.history.replaceState(null, "", at);
  return render(<AppProvider routes={routes}><RouterView /></AppProvider>);
}
const shown = () => JSON.parse(document.querySelector("pre")!.textContent!);

describe("route query prop", () => {
  it("delivers the query deserialized, with defaults, and absent keys absent", () => {
    mount("/search?q=x&live=true&tags=a&tags=b&other=1");
    expect(shown()).toEqual({ q: "x", page: 1, live: true, tags: ["a", "b"] });
  });

  it("omits an absent key that has no default", () => {
    mount("/search");
    expect(shown()).toEqual({ page: 1, live: false });
  });

  it("follows query changes without remounting, and keeps its identity otherwise", () => {
    const view = mount("/search");
    act(() => patch({ q: "y" }));
    expect(shown()).toMatchObject({ q: "y" });
    act(() => go(link("/search", { search: { q: "z", page: 3 } })));
    expect(shown()).toMatchObject({ q: "z", page: 3 });
    expect(mounts).toBe(1);
    const last = seen[seen.length - 1];
    view.rerender(<AppProvider routes={routes}><RouterView /></AppProvider>);
    expect(seen[seen.length - 1]).toBe(last);
  });

  it("does not re-render routes that declare no query", () => {
    mount("/");
    const before = plainRenders;
    act(() => { go(link("/", { search: { q: "x" } })); });
    expect(plainRenders).toBe(before);
  });

  it("keeps the outgoing route's own query while the next route loads", async () => {
    mount("/search?q=mine");
    seen.length = 0;
    act(() => go(link("/lazy", { search: { q: "theirs" } })));
    expect(window.location.search).toBe("?q=theirs");
    expect(shown()).toMatchObject({ q: "mine" });
    await act(async () => { arrive(); });
    expect(await screen.findByText("lazy page")).toBeInTheDocument();
    expect(seen.every((query) => (query as { q?: string }).q === "mine")).toBe(true);
  });

  it("is not disturbed by a workspace opened over the route", async () => {
    mount("/search?q=mine");
    act(() => go({ to: "/workspace/cam/1?q=theirs" } as never));
    expect(window.location.pathname).toBe("/workspace/cam/1");
    expect(shown()).toMatchObject({ q: "mine" });
    await act(async () => {
      window.history.back();
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(window.location.search).toBe("?q=mine");
    expect(shown()).toMatchObject({ q: "mine" });
  });

  it("survives opening and closing a workspace over the route", async () => {
    let actions!: ReturnType<typeof useWorkspaceActions>;
    const Grab = () => { actions = useWorkspaceActions(); return null; };
    window.history.replaceState(null, "", "/search?q=mine");
    render(
      <AppProvider routes={routes} workspaces={workspaces}>
        <Grab />
        <RouterView />
      </AppProvider>,
    );
    const opened = await act(async () =>
      actions.open({ template: "cam", params: { id: "1" }, title: "Cam" } as never),
    );
    expect(window.location.pathname).toContain("/workspace/");
    await act(async () => { await actions.close(opened.id); });
    expect(window.location.pathname + window.location.search).toBe("/search?q=mine");
    expect(shown()).toMatchObject({ q: "mine" });
  });
});
