import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from "vitest";
import { act, createEvent, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import React from "react";
import { createPortal } from "react-dom";
import { AppProvider } from "../provider/AppProvider";
import { Link } from "../components/Link";
import { defineRoutes } from "./RouteRegistry";
import { go } from "./RouterContext";
import { useLocation, useNavigation, usePrompt, useSearchParams } from "./hooks";
import { link, useBackLink, useLink, type LinkElementProps } from "./links";
import type { LinkValue } from "./types";

const Stub = () => null;
const routes = defineRoutes({
  "/": { component: Stub },
  "/walls": { component: Stub },
  "/walls/:id": { component: Stub },
  "/search": { component: Stub },
  "/files/*": { component: Stub },
});

function App({ children, basePath }: { children: React.ReactNode; basePath?: string }) {
  return (
    <AppProvider routes={routes} config={basePath ? { basePath } : {}}>
      {children}
    </AppProvider>
  );
}

const url = () => window.location.pathname + window.location.search;
/** Lets a history.back()/forward() deliver its popstate. */
const settle = () => act(async () => { await new Promise((r) => setTimeout(r, 20)); });

let open: MockInstance<Parameters<typeof window.open>, ReturnType<typeof window.open>>;
beforeEach(() => { open = vi.spyOn(window, "open").mockReturnValue(null); });
afterEach(() => { open.mockRestore(); });

// ─── link ─────────────────────────────────────────────────────────────────────

describe("link", () => {
  it("is inert: building one navigates nowhere", () => {
    const value = link("/walls/:id", { params: { id: "7" }, replace: true });
    expect(value).toEqual({ to: "/walls/:id", params: { id: "7" }, replace: true });
    expect(url()).toBe("/");
  });
});

// ─── go ───────────────────────────────────────────────────────────────────────

describe("go", () => {
  it("navigates to params, search and state", () => {
    render(<App>{null}</App>);
    act(() => go(link("/walls/:id", { params: { id: "a/b" }, search: { mode: "live" }, state: { from: "x" } })));
    expect(url()).toBe("/walls/a%2Fb?mode=live");
    expect(window.history.state).toMatchObject({ from: "x" });
  });

  it("honours replace", () => {
    render(<App>{null}</App>);
    const before = window.history.length;
    act(() => go(link("/walls", { replace: true })));
    expect(url()).toBe("/walls");
    expect(window.history.length).toBe(before);
  });

  it("says so in development when no provider is mounted, instead of doing nothing", () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => {});
    go(link("/walls"));
    expect(error).toHaveBeenCalledWith(expect.stringContaining('go() to "/walls" was ignored'));
    error.mockRestore();
  });
});

// ─── useLink on an anchor ─────────────────────────────────────────────────────

describe("useLink: on an <a>", () => {
  function Anchor(props: React.AnchorHTMLAttributes<HTMLAnchorElement>) {
    return <a {...useLink("/walls/:id", { params: { id: "7" } })} {...props}>wall</a>;
  }

  it("has a real href and navigates on a plain click", async () => {
    render(<App><Anchor /></App>);
    expect(screen.getByRole("link")).toHaveAttribute("href", "/walls/7");
    await userEvent.click(screen.getByRole("link"));
    expect(url()).toBe("/walls/7");
  });

  it("navigates once on Enter, which an anchor turns into a click itself", async () => {
    render(<App><Anchor /></App>);
    const before = window.history.length;
    screen.getByRole("link").focus();
    await userEvent.keyboard("{Enter}");
    expect(url()).toBe("/walls/7");
    expect(window.history.length).toBe(before + 1);
  });

  it.each([
    ["ctrl", { ctrlKey: true }],
    ["meta", { metaKey: true }],
    ["shift", { shiftKey: true }],
    ["alt", { altKey: true }],
  ])("leaves a %s-click to the browser", (_name, modifier) => {
    render(<App><Anchor /></App>);
    const event = createEvent.click(screen.getByRole("link"), modifier);
    fireEvent(screen.getByRole("link"), event);
    expect(event.defaultPrevented).toBe(false);
    expect(open).not.toHaveBeenCalled();
    expect(url()).toBe("/");
  });

  it.each([
    ["target=_blank", { target: "_blank" }],
    ["download", { download: "x" }],
  ])("leaves %s to the browser", (_name, props) => {
    render(<App><Anchor {...props} /></App>);
    const event = createEvent.click(screen.getByRole("link"));
    fireEvent(screen.getByRole("link"), event);
    expect(event.defaultPrevented).toBe(false);
    expect(url()).toBe("/");
  });

  it("still navigates with target=_self", async () => {
    render(<App><Anchor target="_self" /></App>);
    await userEvent.click(screen.getByRole("link"));
    expect(url()).toBe("/walls/7");
  });
});

// ─── useLink on anything else ─────────────────────────────────────────────────

describe("useLink: on an element that is not a link", () => {
  function Card({ children }: { children?: React.ReactNode }) {
    return (
      <div data-testid="card" {...useLink("/walls/:id", { params: { id: "7" }, search: { mode: "live" } })}>
        <span>name</span>
        {children}
      </div>
    );
  }

  it("navigates on click anywhere in it", async () => {
    render(<App><Card /></App>);
    await userEvent.click(screen.getByText("name"));
    expect(url()).toBe("/walls/7?mode=live");
  });

  it("is focusable and follows Enter, not Space", async () => {
    render(<App><Card /></App>);
    await userEvent.tab();
    expect(screen.getByRole("link")).toHaveFocus();
    await userEvent.keyboard(" ");
    expect(url()).toBe("/");
    await userEvent.keyboard("{Enter}");
    expect(url()).toBe("/walls/7?mode=live");
  });

  it.each(["ctrlKey", "metaKey", "shiftKey"])("opens a new tab on %s-click and stays put", (key) => {
    render(<App basePath="/Planner"><Card /></App>);
    fireEvent.click(screen.getByText("name"), { [key]: true });
    expect(open).toHaveBeenCalledWith("/Planner/walls/7?mode=live", "_blank", "noopener");
    expect(window.location.pathname).toBe("/");
  });

  it("opens a new tab on ctrl-Enter", () => {
    render(<App><Card /></App>);
    fireEvent.keyDown(screen.getByTestId("card"), { key: "Enter", ctrlKey: true });
    expect(open).toHaveBeenCalledOnce();
    expect(url()).toBe("/");
  });

  it("opens a new tab on middle-click only, and suppresses autoscroll for it", () => {
    render(<App><Card /></App>);
    const name = screen.getByText("name");
    const press = createEvent.mouseDown(name, { button: 1 });
    fireEvent(name, press);
    expect(press.defaultPrevented).toBe(true);
    fireEvent(name, new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 1 }));
    expect(open).toHaveBeenCalledOnce();
    fireEvent(name, new MouseEvent("auxclick", { bubbles: true, cancelable: true, button: 2 }));
    expect(open).toHaveBeenCalledOnce();
  });

  it("leaves nested controls to themselves", async () => {
    const onDelete = vi.fn();
    render(
      <App>
        <Card>
          <button onClick={onDelete}>delete</button>
          <label>pick <input type="checkbox" /></label>
          <span role="switch" aria-checked="false" tabIndex={0}>toggle</span>
        </Card>
      </App>,
    );
    await userEvent.click(screen.getByText("delete"));
    screen.getByText("delete").focus();
    await userEvent.keyboard("{Enter}");
    expect(onDelete).toHaveBeenCalledTimes(2);
    await userEvent.click(screen.getByText("pick"));
    await userEvent.click(screen.getByText("toggle"));
    fireEvent(screen.getByText("delete"), new MouseEvent("auxclick", { bubbles: true, button: 1 }));
    expect(screen.getByRole("checkbox")).toBeChecked();
    expect(url()).toBe("/");
    expect(open).not.toHaveBeenCalled();
  });

  it("follows a nested link once, to the nested link's destination", async () => {
    render(<App><Card><Link to="/walls">all</Link></Card></App>);
    const before = window.history.length;
    await userEvent.click(screen.getByText("all"));
    expect(url()).toBe("/walls");
    expect(window.history.length).toBe(before + 1);
  });

  it("does not follow a click that ends a text selection, only a later one", () => {
    render(<App><Card /></App>);
    const name = screen.getByText("name");
    window.getSelection()!.selectAllChildren(name);
    fireEvent.click(name);
    expect(url()).toBe("/");
    window.getSelection()!.removeAllRanges();
    fireEvent.click(name);
    expect(url()).toBe("/walls/7?mode=live");
  });

  it("ignores clicks on a player's controls", async () => {
    render(<App><Card><video controls data-testid="player" /></Card></App>);
    await userEvent.click(screen.getByTestId("player"));
    expect(url()).toBe("/");
  });

  it("ignores clicks that bubble out of a portal", async () => {
    render(<App><Card>{createPortal(<p>dialog backdrop</p>, document.body)}</Card></App>);
    await userEvent.click(screen.getByText("dialog backdrop"));
    expect(url()).toBe("/");
  });

  it("stands down when the event was already handled", async () => {
    render(<App><Card><i onClick={(e) => e.preventDefault()}>handled</i></Card></App>);
    await userEvent.click(screen.getByText("handled"));
    expect(url()).toBe("/");
  });

  it("navigates once from a <button>, without submitting its form", async () => {
    const onSubmit = vi.fn((e: React.FormEvent) => e.preventDefault());
    const Button = () => <button {...useLink("/walls")}>all</button>;
    render(<App><form onSubmit={onSubmit}><Button /></form></App>);
    const before = window.history.length;
    screen.getByText("all").focus();
    await userEvent.keyboard("{Enter}");
    expect(url()).toBe("/walls");
    expect(window.history.length).toBe(before + 1);
    expect(onSubmit).not.toHaveBeenCalled();
  });
});

// ─── aria-current ─────────────────────────────────────────────────────────────

describe("useLink: aria-current", () => {
  function current(at: string, value: LinkValue) {
    window.history.replaceState(null, "", at);
    const Probe = () => {
      const { to, ...options } = value;
      return <a {...useLink(to, options as never)}>x</a>;
    };
    const view = render(<App><Probe /></App>);
    const result = screen.getByText("x").getAttribute("aria-current");
    view.unmount();
    return result;
  }

  it("marks the page the link leads to, not the route it belongs to", () => {
    const seven = link("/walls/:id", { params: { id: "7" } });
    expect(current("/walls/7", seven)).toBe("page");
    expect(current("/walls/42", seven)).toBeNull();
    expect(current("/walls", seven)).toBeNull();
    expect(current("/walls/7", link("/walls"))).toBeNull();
  });

  it("compares the query values the link names, and only those", () => {
    const live = link("/search", { search: { mode: "live", tags: ["a", "b"] } });
    expect(current("/search?mode=live&tags=a&tags=b&page=2", live)).toBe("page");
    expect(current("/search?mode=rec&tags=a&tags=b", live)).toBeNull();
    expect(current("/search?mode=live&tags=a", live)).toBeNull();
    expect(current("/search?mode=live", link("/search"))).toBe("page");
    const any = link("/search", { search: { mode: undefined } });
    expect(current("/search?page=2", any)).toBe("page");
    expect(current("/search?mode=live", any)).toBeNull();
  });

  it("compares params decoded", () => {
    // encodeURIComponent writes "%40"; a typed URL keeps the "@".
    expect(current("/walls/a@b", link("/walls/:id", { params: { id: "a@b" } }))).toBe("page");
  });

  it("follows navigation", () => {
    const Probe = () => <a {...useLink("/walls")}>x</a>;
    render(<App><Probe /></App>);
    expect(screen.getByText("x")).not.toHaveAttribute("aria-current");
    act(() => go(link("/walls")));
    expect(screen.getByText("x")).toHaveAttribute("aria-current", "page");
  });
});

// ─── <Link> on top of it ──────────────────────────────────────────────────────

describe("Link: search, wildcards and target", () => {
  it("serializes search into the href and the navigation", async () => {
    render(
      <App>
        <Link to="/search" search={{ q: "a&b", page: 2, live: true, tags: ["x", "y"], none: undefined, empty: [] }}>
          go
        </Link>
      </App>,
    );
    const href = "/search?q=a%26b&page=2&live=true&tags=x&tags=y";
    expect(screen.getByRole("link")).toHaveAttribute("href", href);
    await userEvent.click(screen.getByRole("link"));
    expect(url()).toBe(href);
  });

  it("reaches a wildcard route through its * param", async () => {
    render(<App><Link to="/files/*" params={{ "*": "docs/read me.md" }}>file</Link></App>);
    await userEvent.click(screen.getByRole("link"));
    expect(url()).toBe("/files/docs/read%20me.md");
  });

  it("lets target=_blank open its tab instead of moving this one", () => {
    render(<App><Link to="/walls" target="_blank">new tab</Link></App>);
    const event = createEvent.click(screen.getByRole("link"));
    fireEvent(screen.getByRole("link"), event);
    expect(event.defaultPrevented).toBe(false);
    expect(url()).toBe("/");
  });

  it("adds only aria-current to the anchor, and yields to the app's own", () => {
    render(<App><Link to="/">home</Link><Link to="/" aria-current="step">mine</Link></App>);
    expect(screen.getByText("home").getAttributeNames().sort()).toEqual(["aria-current", "href"]);
    expect(screen.getByText("mine")).toHaveAttribute("aria-current", "step");
  });
});

// ─── useBackLink ──────────────────────────────────────────────────────────────

describe("useBackLink", () => {
  let nav: ReturnType<typeof useNavigation>;
  let setSearch: ReturnType<typeof useSearchParams>[1];
  function Back({ fallback = "/walls" }: { fallback?: string | LinkValue }) {
    const { path, searchParams, canGoBack } = useLocation();
    nav = useNavigation();
    [, setSearch] = useSearchParams();
    const back: LinkElementProps = useBackLink({ fallback });
    return (
      <>
        <a {...back}>back</a>
        <p data-testid="at">{path}?{searchParams.toString()} {String(canGoBack)}</p>
      </>
    );
  }
  const at = () => screen.getByTestId("at").textContent;
  const back = () => screen.getByText("back");

  it("leads to the fallback on a deep link, replacing the entry", async () => {
    window.history.replaceState(null, "", "/walls/7");
    render(<App><Back /></App>);
    expect(back()).toHaveAttribute("href", "/walls");
    const before = window.history.length;
    await userEvent.click(back());
    expect(url()).toBe("/walls");
    expect(window.history.length).toBe(before);
  });

  it("takes a link value as the fallback", () => {
    window.history.replaceState(null, "", "/search");
    render(<App><Back fallback={link("/walls/:id", { params: { id: "7" }, search: { m: 1 } })} /></App>);
    expect(back()).toHaveAttribute("href", "/walls/7?m=1");
  });

  it("goes back to the previous entry, query included, and keeps forward", async () => {
    render(<App><Back /></App>);
    act(() => go(link("/search", { search: { q: "x" } })));
    act(() => setSearch(new URLSearchParams("q=y&page=2")));
    act(() => go(link("/walls/:id", { params: { id: "7" }, search: { tab: "2" } })));
    expect(back()).toHaveAttribute("href", "/search?q=y&page=2");

    const before = window.history.length;
    act(() => { back().click(); });
    // Synchronously right: history.back() has not moved the address bar yet,
    // so reading it here would hand /search the query of /walls/7.
    expect(at()).toBe("/search?q=y&page=2 true");
    await settle();
    expect(at()).toBe("/search?q=y&page=2 true");
    expect(url()).toBe("/search?q=y&page=2");
    expect(back()).toHaveAttribute("href", "/");
    expect(window.history.length).toBe(before);

    act(() => window.history.forward());
    await settle();
    expect(url()).toBe("/walls/7?tab=2");
    expect(back()).toHaveAttribute("href", "/search?q=y&page=2");
  });

  it("does not name a wrong page when the browser kept entries from before a reload", async () => {
    render(<App><Back /></App>).unmount();
    // The session a reload interrupts: "/" → "/search" → "/walls/7".
    window.history.pushState({ __mksRouterIndex: 1 }, "", "/search");
    window.history.pushState({ __mksRouterIndex: 2 }, "", "/walls/7");
    render(<App><Back /></App>);
    act(() => window.history.back());
    await settle();
    // Something precedes /search, but this page load never saw what: the
    // href falls back, while the click still goes to the real entry.
    expect(at()).toBe("/search? true");
    expect(back()).toHaveAttribute("href", "/walls");
    await userEvent.click(back());
    await settle();
    expect(url()).toBe("/");
  });

  it("asks before leaving like any navigation", async () => {
    const confirm = vi.spyOn(window, "confirm").mockReturnValue(false);
    const Dirty = () => { usePrompt("leave?", true); return null; };
    window.history.replaceState(null, "", "/walls/7");
    render(<App><Dirty /><Back /></App>);
    await userEvent.click(back());
    expect(confirm).toHaveBeenCalledOnce();
    expect(url()).toBe("/walls/7");
    confirm.mockRestore();
  });

  it("updates the href with basePath applied", () => {
    window.history.replaceState(null, "", "/Planner");
    render(<App basePath="/Planner"><Back /></App>);
    expect(back()).toHaveAttribute("href", "/Planner/walls");
    act(() => nav.navigate("/search?q=x"));
    act(() => nav.navigate("/walls"));
    expect(back()).toHaveAttribute("href", "/Planner/search?q=x");
  });
});
