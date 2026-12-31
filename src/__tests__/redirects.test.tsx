import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { act, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { AppProvider, type AppConfig } from "../provider/AppProvider";
import { Link } from "../components/Link";
import { RouterView } from "../components/RouterView";
import { defineRoutes } from "../router/RouteRegistry";
import { go } from "../router/RouterContext";
import { usePrompt } from "../router/hooks";
import { link } from "../router/links";

const page = (name: string) => () => <h1>{name}</h1>;

const routes = defineRoutes({
  "/": { redirect: "/day" },
  "/day": { component: page("day") },
  "/walls/:id": { component: ({ params }) => <h1>wall {params.id}</h1> },
  "/monitoring/:id": { redirect: ({ id }) => ({ to: "/walls/:id", params: { id } }) },
  "/find": { redirect: { to: "/search", search: { q: "a&b" } } },
  "/search": { component: page("search"), query: { q: { type: "string" } } },
  // A redirect whose target is nested under it by path.
  "/settings": { redirect: "/settings/profile" },
  "/settings/profile": { component: page("profile") },
  "/chain": { redirect: "/monitoring-hub" },
  "/monitoring-hub": { redirect: { to: "/monitoring/:id", params: { id: "hub" } } },
  "/denied": { component: page("denied"), guard: () => false },
  "/to-denied": { redirect: "/denied" },
  "/slow": { component: page("slow"), guard: async () => true },
  "/to-slow": { redirect: "/slow" },
  "/to-guarded": { redirect: "/guarded" },
  "/guarded": { component: page("guarded"), guard: () => "/" },
  "/loop-a": { redirect: "/loop-b" },
  "/loop-b": { redirect: "/loop-a" },
  "/count/:n": { redirect: ({ n }) => ({ to: "/count/:n", params: { n: String(Number(n) + 1) } }) },
});

const url = () => window.location.pathname + window.location.search;
const heading = () => screen.queryByRole("heading")?.textContent ?? null;

function mount(at: string, config: AppConfig = {}, extra: React.ReactNode = null) {
  window.history.replaceState(null, "", at);
  return render(
    <AppProvider routes={routes} config={{ defaultLoading: <p>loading</p>, ...config }}>
      {extra}
      <RouterView fallback={<p>not found</p>} />
    </AppProvider>,
  );
}

let error: MockInstance<Parameters<typeof console.error>, void>;
beforeEach(() => { error = vi.spyOn(console, "error").mockImplementation(() => {}); });
afterEach(() => { error.mockRestore(); });

describe("redirect: on launch", () => {
  it.each([
    ["a plain key", "/", "day", "/day"],
    ["params through a function", "/monitoring/a%2Fb", "wall a/b", "/walls/a%2Fb"],
    ["search", "/find", "search", "/search?q=a%26b"],
    ["a child of the redirecting route", "/settings", "profile", "/settings/profile"],
    ["several hops", "/chain", "wall hub", "/walls/hub"],
  ])("follows %s", (_name, at, shows, lands) => {
    const before = window.history.length;
    mount(at);
    expect(heading()).toBe(shows);
    expect(url()).toBe(lands);
    expect(window.history.length).toBe(before);
    expect(error).not.toHaveBeenCalled();
  });

  it("drops the query of the URL it redirects from", () => {
    mount("/?utm=x");
    expect(url()).toBe("/day");
  });

  it("works under a basePath", () => {
    mount("/Planner", { basePath: "/Planner" });
    expect(heading()).toBe("day");
    expect(url()).toBe("/Planner/day");
  });

  it("gives the target's guard the launch route's treatment", async () => {
    mount("/to-denied").unmount();
    mount("/to-denied");
    expect(screen.getByText("not found")).toBeInTheDocument();
  });

  it("shows loading while the target's async guard settles", async () => {
    mount("/to-slow");
    expect(screen.getByText("loading")).toBeInTheDocument();
    expect(await screen.findByText("slow")).toBeInTheDocument();
    expect(url()).toBe("/slow");
  });

  it("follows a guard that answers with a redirecting route", () => {
    mount("/to-guarded");
    expect(heading()).toBe("day");
    expect(url()).toBe("/day");
  });

  it("stays on loading for a cycle, and names it", () => {
    mount("/loop-a");
    expect(screen.getByText("loading")).toBeInTheDocument();
    expect(error).toHaveBeenCalledWith(expect.stringContaining("/loop-a → /loop-b → /loop-a"));
  });

  it("stops redirects that name a new path every time", () => {
    mount("/count/1");
    expect(screen.getByText("loading")).toBeInTheDocument();
    expect(error).toHaveBeenCalledWith(expect.stringContaining("Redirect cycle"));
  });
});

describe("redirect: on navigation", () => {
  it("adds one entry, for the target", () => {
    mount("/walls/1");
    const before = window.history.length;
    act(() => go(link("/settings")));
    expect(heading()).toBe("profile");
    expect(url()).toBe("/settings/profile");
    expect(window.history.length).toBe(before + 1);
  });

  it("reports and asks once, about the target", async () => {
    const onNavigate = vi.fn();
    const onBeforeNavigate = vi.fn();
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(true);
    const Dirty = () => { usePrompt("leave?", true); return null; };
    mount("/walls/1", { onNavigate, onBeforeNavigate }, <><Dirty /><Link to="/settings">s</Link></>);
    await userEvent.click(screen.getByText("s"));
    expect(confirm).toHaveBeenCalledOnce();
    expect(onBeforeNavigate).toHaveBeenCalledOnce();
    expect(onNavigate).toHaveBeenCalledOnce();
    expect(onNavigate.mock.calls[0]![0]).toMatchObject({ to: "/settings/profile", type: "push" });
    confirm.mockRestore();
  });

  it("stays put on a cycle", () => {
    mount("/walls/1");
    act(() => go(link("/loop-a")));
    expect(heading()).toBe("wall 1");
    expect(url()).toBe("/walls/1");
  });

  it("replaces a history entry that has become a redirect", async () => {
    mount("/walls/1");
    // As left behind by a version of the app where /settings was a page.
    window.history.replaceState(null, "", "/settings");
    window.history.pushState({ __mksRouterIndex: 1 }, "", "/walls/1");
    await act(async () => {
      window.history.back();
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(heading()).toBe("profile");
    expect(url()).toBe("/settings/profile");
  });
});

describe("redirect: definition", () => {
  it("never catches a workspace URL, even as a wildcard", () => {
    const catchAll = defineRoutes({
      "/day": { component: page("day") },
      "/*": { redirect: "/day" },
    });
    window.history.replaceState(null, "", "/nowhere");
    render(<AppProvider routes={catchAll}><RouterView /></AppProvider>);
    expect(url()).toBe("/day");
    act(() => go({ to: "/workspace/cam/1" } as never));
    expect(url()).toBe("/workspace/cam/1");
  });

  it("rejects a route that also has a component", () => {
    expect(() =>
      defineRoutes({ "/": { redirect: "/day", component: page("x") }, "/day": { component: page("day") } } as never),
    ).toThrow(/both "redirect" and "component"/);
  });
});
