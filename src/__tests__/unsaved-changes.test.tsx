/**
 * Unsaved changes, end to end: `useDirty` reports, leaving asks, the app's
 * `confirmLeave` dialog answers. Back and forward go through jsdom's real
 * history, which is asynchronous like the browser's.
 */
import React, { StrictMode, useState } from "react";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  AppProvider,
  Link,
  RouterView,
  defineRoutes,
  defineWorkspaces,
  go,
  link,
  navigate,
  useDirty,
  useNavigation,
  usePrompt,
  useWorkspaceActions,
  type AppConfig,
  type ConfirmLeaveProps,
  type SaveUnsaved,
} from "../index";

// ─── The app ──────────────────────────────────────────────────────────────────

/** What the pages under test do; each test sets what it needs. */
let save: SaveUnsaved | undefined;
let markSaved: () => void;
let back: () => void;
let openWorkspace: ReturnType<typeof useWorkspaceActions>;

function Editor({ name = "editor" }: { name?: string }) {
  const [text, setText] = useState("");
  markSaved = useDirty(text !== "", save ? { save } : {});
  return <input aria-label={name} value={text} onChange={(e) => setText(e.target.value)} />;
}

const page = (name: string, extra?: React.ReactNode) =>
  function Page({ outlet }: { outlet: React.ReactNode }) {
    return <div><h1>{name}</h1>{extra}{outlet}</div>;
  };

const Never = React.lazy(() => new Promise<{ default: React.ComponentType }>(() => {}));

function dialog(label: string) {
  return function Dialog({ to, stay, discard, save: saveAndLeave, isSaving }: ConfirmLeaveProps) {
    return (
      <div role="alertdialog" aria-label={label}>
        <output>{to}</output>
        <button onClick={stay}>Stay</button>
        <button onClick={discard}>Discard</button>
        {saveAndLeave && <button onClick={saveAndLeave}>{isSaving ? "Saving" : "Save"}</button>}
      </div>
    );
  };
}
const AppDialog = dialog("app");
const LayoutDialog = dialog("layout");
const LeafDialog = dialog("leaf");

let guard: (() => boolean | string | Promise<boolean | string>) | undefined;

const routes = defineRoutes({
  "/": { component: page("home") },
  "/other": { component: page("other"), guard: () => guard?.() ?? true },
  "/third": { component: page("third") },
  "/old": { redirect: "/third" },
  "/slow": { component: Never },
  "/edit": { component: page("edit", <Editor />) },
  "/note/:id": { component: page("note", <Editor />) },
  "/wall": {
    component: page("wall", <Editor name="layout" />),
    index: () => <Editor name="index" />,
    confirmLeave: LayoutDialog,
  },
  "/wall/a": { component: page("wall a", <Editor name="leaf" />), confirmLeave: LeafDialog },
  "/wall/b": { component: page("wall b", <Editor name="leaf" />) },
  "/pair": { component: page("pair", <><Editor name="one" /><Editor name="two" /></>) },
});

const workspaces = defineWorkspaces({
  cam: { component: () => <p>workspace</p>, schema: { id: "string" } },
});

function Shell() {
  ({ back } = useNavigation());
  openWorkspace = useWorkspaceActions();
  return <Link to="/other">other link</Link>;
}

function renderApp(at: string, config: AppConfig = { confirmLeave: AppDialog }, strict = false) {
  // An entry of its own to start from; earlier tests' entries stay behind it.
  window.history.pushState(null, "", at);
  const app = (
    <AppProvider routes={routes} workspaces={workspaces} config={{ adapter: "stack", ...config }}>
      <Shell />
      <RouterView />
    </AppProvider>
  );
  return render(strict ? <StrictMode>{app}</StrictMode> : app);
}

const edit = (name = "editor", value = "draft") =>
  fireEvent.change(screen.getByLabelText(name), { target: { value } });
const press = (name: string) => fireEvent.click(screen.getByText(name));
const goTo = (to: string) => act(() => { navigate(to); });
const at = () => window.location.pathname + window.location.search;
const asked = () => screen.queryByRole("alertdialog");
const isOn = (heading: string) =>
  waitFor(() => expect(screen.getAllByRole("heading").map((h) => h.textContent)).toContain(heading));
/** Lets queued traversals, and the popstate each one causes, run. */
const settle = () => act(() => new Promise<void>((resolve) => setTimeout(resolve, 30)));
const browser = async (delta: number) => {
  act(() => { window.history.go(delta); });
  await settle();
};

beforeEach(() => {
  save = undefined;
  guard = undefined;
  vi.stubGlobal("scrollTo", vi.fn());
  vi.spyOn(window, "confirm").mockReturnValue(false);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// ─── Holding a navigation ─────────────────────────────────────────────────────

describe("unsaved changes: the dialog", () => {
  it("does not ask while nothing is unsaved", async () => {
    renderApp("/edit");
    press("other link");
    await isOn("other");
    expect(asked()).toBeNull();
  });

  it("holds a link, go() and back() until answered", async () => {
    renderApp("/");
    goTo("/edit");
    await isOn("edit");
    edit();
    for (const [leave, to] of [
      [() => press("other link"), "/other"],
      [() => act(() => { go(link("/third")); }), "/third"],
      [() => act(() => { back(); }), "/"],
    ] as const) {
      leave();
      expect(asked()!.querySelector("output")!.textContent).toBe(to);
      expect(at()).toBe("/edit");
      press("Stay");
      expect(asked()).toBeNull();
    }
    await settle();
    expect(at()).toBe("/edit");
    expect(screen.getByLabelText<HTMLInputElement>("editor").value).toBe("draft");
    expect(window.confirm).not.toHaveBeenCalled();
  });

  it("leaves on Discard, with the query and history mode it was asked for", async () => {
    renderApp("/edit");
    edit();
    const length = window.history.length;
    act(() => { navigate("/other?tab=2", { replace: true }); });
    press("Discard");
    expect(at()).toBe("/other?tab=2");
    expect(window.history.length).toBe(length);
    await isOn("other");
  });

  it("goes back on Discard", async () => {
    renderApp("/");
    goTo("/edit");
    await isOn("edit");
    edit();
    act(() => { back(); });
    press("Discard");
    await isOn("home");
    await settle();
    expect(at()).toBe("/");
    expect(asked()).toBeNull();
  });

  it("follows the latest destination when asked twice, and old answers go dead", async () => {
    let answers!: ConfirmLeaveProps;
    renderApp("/edit", { confirmLeave: (props) => { answers = props; return null; } });
    edit();
    goTo("/other");
    const first = answers;
    goTo("/third");
    act(() => { first.discard(); });
    expect(at()).toBe("/edit");
    act(() => { answers.discard(); });
    expect(at()).toBe("/third");
    await isOn("third");
  });

  it("only the first answer counts, for dialogs that also report closing", async () => {
    let answers!: ConfirmLeaveProps;
    renderApp("/edit", { confirmLeave: (props) => { answers = props; return null; } });
    edit();
    goTo("/other");
    act(() => { answers.discard(); answers.stay(); answers.discard(); });
    expect(at()).toBe("/other");
    await isOn("other");
  });

  it("asks once when a redirect or a guard sends the user on", async () => {
    guard = () => "/third";
    renderApp("/edit");
    edit();
    goTo("/old");
    expect(asked()!.querySelector("output")!.textContent).toBe("/third");
    press("Stay");
    goTo("/other");
    press("Discard");
    expect(at()).toBe("/third");
    expect(asked()).toBeNull();
    await isOn("third");
  });

  it("asks before events and guards hear of the navigation", async () => {
    const order: string[] = [];
    guard = () => { order.push("guard"); return true; };
    renderApp("/edit", {
      confirmLeave: AppDialog,
      onBeforeNavigate: () => { order.push("before"); },
    });
    edit();
    goTo("/other");
    expect(order).toEqual([]);
    press("Discard");
    expect(order).toEqual(["before", "guard"]);
    await isOn("other");
  });

  it("works under StrictMode", async () => {
    renderApp("/edit", { confirmLeave: AppDialog }, true);
    edit();
    press("other link");
    expect(asked()).not.toBeNull();
    press("Discard");
    await isOn("other");
  });

  it("falls back to the native confirm without a dialog", async () => {
    renderApp("/edit", {});
    edit();
    goTo("/other");
    expect(window.confirm).toHaveBeenCalledOnce();
    expect(at()).toBe("/edit");
    vi.mocked(window.confirm).mockReturnValue(true);
    goTo("/other");
    expect(at()).toBe("/other");
    await isOn("other");
  });
});

// ─── What counts as leaving ───────────────────────────────────────────────────

describe("unsaved changes: only leaving asks", () => {
  it("does not ask on a query change", () => {
    renderApp("/edit");
    edit();
    goTo("/edit?tab=2");
    expect(asked()).toBeNull();
    expect(at()).toBe("/edit?tab=2");
  });

  it("asks when the route's own params change", () => {
    renderApp("/note/1");
    edit();
    goTo("/note/2");
    expect(asked()).not.toBeNull();
    expect(at()).toBe("/note/1");
  });

  it("does not ask when moving between children of a dirty layout", async () => {
    renderApp("/wall/a");
    edit("layout");
    goTo("/wall/b");
    expect(asked()).toBeNull();
    await isOn("wall b");
    goTo("/other");
    expect(asked()).not.toBeNull();
  });

  it("asks when a dirty child is swapped for its sibling", () => {
    renderApp("/wall/a");
    edit("leaf");
    goTo("/wall/b");
    expect(asked()).not.toBeNull();
  });

  it("asks when a child takes the place of a dirty index", () => {
    renderApp("/wall");
    edit("index");
    goTo("/wall/b");
    expect(asked()).not.toBeNull();
  });

  it("shows the nearest dialog to what would be lost", () => {
    renderApp("/wall/a");
    edit("layout");
    goTo("/other");
    expect(asked()!.getAttribute("aria-label")).toBe("layout");
    press("Stay");
    edit("leaf");
    goTo("/other");
    expect(asked()!.getAttribute("aria-label")).toBe("leaf");
  });

  it("keeps asking while any of several reporters is dirty", () => {
    renderApp("/pair");
    edit("one");
    edit("two");
    edit("one", "");
    goTo("/other");
    expect(asked()).not.toBeNull();
    press("Stay");
    edit("two", "");
    goTo("/other");
    expect(at()).toBe("/other");
  });

  it("does not ask again about a page already left, while the next one loads", () => {
    renderApp("/edit");
    edit();
    goTo("/slow");
    press("Discard");
    expect(screen.getByLabelText("editor")).toBeTruthy();
    goTo("/third");
    expect(asked()).toBeNull();
    expect(at()).toBe("/third");
  });

  it("never asks to open, or to close, a workspace over a dirty page", async () => {
    renderApp("/edit");
    edit();
    let id = "";
    await act(async () => {
      id = (await openWorkspace.open({ template: "cam", title: "Cam", params: { id: "1" } })).id;
    });
    expect(at()).toMatch(/^\/workspace\/cam\//);
    await act(() => openWorkspace.close(id));
    expect(asked()).toBeNull();
    expect(at()).toBe("/edit");
    expect(screen.getByLabelText<HTMLInputElement>("editor").value).toBe("draft");
  });
});

// ─── The browser's own back and forward ───────────────────────────────────────

describe("unsaved changes: browser back and forward", () => {
  /** home → edit (dirty) → with /third still ahead. */
  async function dirtyInTheMiddle(config?: AppConfig) {
    renderApp("/", config);
    goTo("/edit");
    goTo("/third");
    await isOn("third");
    await browser(-1);
    await isOn("edit");
    edit();
  }

  it("holds the page and the address bar, and keeps the forward entries on Stay", async () => {
    await dirtyInTheMiddle();
    await browser(-1);
    expect(asked()!.querySelector("output")!.textContent).toBe("/");
    expect(at()).toBe("/edit");
    press("Stay");
    await settle();
    expect(at()).toBe("/edit");
    edit("editor", "");
    await browser(1);
    await isOn("third");
  });

  it("repeats the move on Discard, forward entries intact", async () => {
    await dirtyInTheMiddle();
    await browser(-1);
    press("Discard");
    await settle();
    expect(at()).toBe("/");
    await isOn("home");
    await browser(2);
    await isOn("third");
  });

  it("repeats a forward move, and one of several steps", async () => {
    await dirtyInTheMiddle();
    await browser(1);
    expect(asked()!.querySelector("output")!.textContent).toBe("/third");
    press("Discard");
    await settle();
    await isOn("third");
  });

  it("asks once per press of Back", async () => {
    await dirtyInTheMiddle();
    await browser(-1);
    await browser(-1);
    expect(at()).toBe("/edit");
    press("Discard");
    await settle();
    expect(at()).toBe("/");
    expect(asked()).toBeNull();
  });

  it("keeps the history on a native refusal too", async () => {
    await dirtyInTheMiddle({});
    await browser(-1);
    expect(window.confirm).toHaveBeenCalledOnce();
    expect(at()).toBe("/edit");
    edit("editor", "");
    await browser(1);
    await isOn("third");
  });

  it("keeps the app's own history state through a refusal", async () => {
    renderApp("/");
    act(() => { navigate("/edit", { state: { from: "list" } }); });
    await isOn("edit");
    edit();
    await browser(-1);
    press("Stay");
    await settle();
    expect(window.history.state).toMatchObject({ from: "list" });
  });

  it("undoes a refused guard without rewriting the history", async () => {
    renderApp("/other");
    goTo("/edit");
    goTo("/third");
    await browser(-1);
    await isOn("edit");
    guard = () => false;
    await browser(-1);
    expect(at()).toBe("/edit");
    await browser(1);
    await isOn("third");
  });

  it("does not reload when a late refusal finds the user elsewhere", async () => {
    let refuse = (_: boolean) => {};
    renderApp("/other");
    goTo("/edit");
    await isOn("edit");
    guard = () => new Promise<boolean>((resolve) => { refuse = resolve; });
    await browser(-1);
    const goSpy = vi.spyOn(window.history, "go");
    goTo("/third");
    await act(async () => { refuse(false); });
    expect(goSpy).not.toHaveBeenCalled();
    expect(at()).toBe("/third");
  });

  it("brings back an entry whose place in the history is unknown", async () => {
    renderApp("/");
    goTo("/edit");
    await isOn("edit");
    edit();
    // Another script wrote this entry, so the router cannot count from it.
    act(() => {
      window.history.replaceState(null, "", "/third");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(asked()).not.toBeNull();
    expect(at()).toBe("/edit");
    press("Discard");
    await settle();
    expect(at()).toBe("/third");
  });
});

// ─── Saving ───────────────────────────────────────────────────────────────────

describe("unsaved changes: saving", () => {
  it("offers to save only when everything unsaved can be", () => {
    renderApp("/edit");
    edit();
    goTo("/other");
    expect(screen.queryByText("Save")).toBeNull();
  });

  it("saves, then leaves", async () => {
    const saved = vi.fn(() => true);
    save = saved;
    renderApp("/edit");
    edit();
    goTo("/other");
    press("Save");
    expect(saved).toHaveBeenCalledOnce();
    expect(at()).toBe("/other");
    await isOn("other");
  });

  it("waits for an async save, reporting isSaving, and saves once", async () => {
    let finish = (_: boolean) => {};
    const saved = vi.fn(() => new Promise<boolean>((resolve) => { finish = resolve; }));
    save = saved;
    renderApp("/edit");
    edit();
    goTo("/other");
    press("Save");
    press("Saving");
    expect(saved).toHaveBeenCalledOnce();
    expect(at()).toBe("/edit");
    await act(async () => { finish(true); });
    expect(at()).toBe("/other");
  });

  it("stays when the save says it did not work", async () => {
    save = () => false;
    renderApp("/edit");
    edit();
    goTo("/other");
    press("Save");
    expect(asked()).toBeNull();
    expect(at()).toBe("/edit");
    save = async () => false;
    edit("editor", "draft 2");
    goTo("/other");
    await act(async () => { press("Save"); });
    expect(at()).toBe("/edit");
  });

  it("stays when the save returns nothing, whatever the types say", async () => {
    save = (() => {}) as unknown as SaveUnsaved;
    renderApp("/edit");
    edit();
    goTo("/other");
    await act(async () => { press("Save"); });
    expect(at()).toBe("/edit");
  });

  it("stays when the save rejects, and leaves the error to surface", async () => {
    const seen: unknown[] = [];
    const onRejection = (reason: unknown) => { seen.push(reason); };
    const others = process.listeners("unhandledRejection");
    process.removeAllListeners("unhandledRejection");
    process.on("unhandledRejection", onRejection);
    try {
      save = () => Promise.reject(new Error("offline"));
      renderApp("/edit");
      edit();
      goTo("/other");
      await act(async () => { press("Save"); });
      await settle();
      expect(at()).toBe("/edit");
      expect(asked()).toBeNull();
      expect(seen).toEqual([new Error("offline")]);
    } finally {
      process.off("unhandledRejection", onRejection);
      for (const listener of others) process.on("unhandledRejection", listener);
    }
  });

  it("can be given up on while saving", async () => {
    let finish = (_: boolean) => {};
    save = () => new Promise<boolean>((resolve) => { finish = resolve; });
    renderApp("/edit");
    edit();
    goTo("/other");
    press("Save");
    press("Stay");
    await act(async () => { finish(true); });
    expect(at()).toBe("/edit");
  });

  it("saves the latest version of the work", async () => {
    const stored: string[] = [];
    save = () => { stored.push(screen.getByLabelText<HTMLInputElement>("editor").value); return true; };
    renderApp("/edit");
    edit();
    goTo("/other");
    edit("editor", "newer");
    press("Save");
    expect(stored).toEqual(["newer"]);
  });

  it("lets a save handler that closes the page itself decide where to go", async () => {
    save = () => { navigate("/third"); return true; };
    renderApp("/edit");
    edit();
    goTo("/other");
    press("Save");
    expect(at()).toBe("/third");
    expect(asked()).toBeNull();
    await isOn("third");
  });

  it("ignores Back while saving", async () => {
    let finish = (_: boolean) => {};
    save = () => new Promise<boolean>((resolve) => { finish = resolve; });
    renderApp("/");
    goTo("/edit");
    await isOn("edit");
    edit();
    goTo("/other");
    press("Save");
    await browser(-1);
    expect(at()).toBe("/edit");
    await act(async () => { finish(true); });
    expect(at()).toBe("/other");
  });
});

// ─── markSaved ────────────────────────────────────────────────────────────────

describe("unsaved changes: leaving right after saving", () => {
  it("does not ask in the same step as markSaved()", async () => {
    renderApp("/");
    goTo("/edit");
    await isOn("edit");
    edit();
    act(() => { markSaved(); back(); });
    await isOn("home");
    expect(asked()).toBeNull();
  });

  it("protects the next edit again", () => {
    renderApp("/edit");
    edit();
    act(() => { markSaved(); });
    edit("editor", "draft 2");
    goTo("/other");
    expect(asked()).not.toBeNull();
  });

  /**
   * On /edit, with the entry behind it from before a reload: the router knows
   * there is one, but not what it is until it arrives there.
   */
  async function reloadedInTheMiddle() {
    const { unmount } = renderApp("/");
    goTo("/edit");
    goTo("/third");
    unmount();
    render(
      <AppProvider routes={routes} workspaces={workspaces} config={{ adapter: "stack", confirmLeave: AppDialog }}>
        <Shell />
        <RouterView />
      </AppProvider>,
    );
    await browser(-1);
    await isOn("edit");
    edit();
  }

  it("asks on arrival when Back leads to an entry from before a reload", async () => {
    await reloadedInTheMiddle();
    act(() => { back(); });
    await settle();
    expect(asked()!.querySelector("output")!.textContent).toBe("/");
    expect(at()).toBe("/edit");
    press("Discard");
    await settle();
    expect(at()).toBe("/");
  });

  it("does not, right after markSaved(), even if the page renders in between", async () => {
    await reloadedInTheMiddle();
    act(() => { markSaved(); back(); });
    edit("editor", "still dirty");
    await settle();
    expect(asked()).toBeNull();
    expect(at()).toBe("/");
  });

  it("nor when a save handler goes back there itself", async () => {
    save = () => { back(); return true; };
    await reloadedInTheMiddle();
    goTo("/other");
    press("Save");
    await settle();
    expect(asked()).toBeNull();
    expect(at()).toBe("/");
  });
});

// ─── Page unload, and the older API ───────────────────────────────────────────

describe("unsaved changes: page unload", () => {
  const unload = () => {
    const event = new Event("beforeunload", { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };

  it("warns only while something is unsaved", () => {
    renderApp("/edit");
    expect(unload()).toBe(false);
    edit();
    expect(unload()).toBe(true);
    edit("editor", "");
    expect(unload()).toBe(false);
  });

  it("does not warn about a page already left", () => {
    renderApp("/edit");
    edit();
    goTo("/slow");
    press("Discard");
    expect(unload()).toBe(false);
  });

  it("warns, but does not ask on navigation, outside any route", () => {
    window.history.pushState(null, "", "/");
    render(
      <AppProvider routes={routes} config={{ confirmLeave: AppDialog }}>
        <Editor name="global" />
        <RouterView />
      </AppProvider>,
    );
    edit("global");
    goTo("/other");
    expect(asked()).toBeNull();
    expect(at()).toBe("/other");
    expect(unload()).toBe(true);
  });
});

describe("usePrompt alongside useDirty", () => {
  function Prompt({ text, when }: { text: string; when: boolean }) {
    usePrompt(text, when);
    return null;
  }

  it("keeps the other prompt when one is cleaned up", () => {
    window.history.pushState(null, "", "/");
    const app = (second: boolean) => (
      <AppProvider routes={routes}>
        <Prompt text="first" when />
        <Prompt text="second" when={second} />
        <RouterView />
      </AppProvider>
    );
    const { rerender } = render(app(true));
    rerender(app(false));
    goTo("/other");
    expect(vi.mocked(window.confirm).mock.calls).toEqual([["first"]]);
    expect(at()).toBe("/");
  });

  it("uses the app's dialog once there is one", () => {
    window.history.pushState(null, "", "/");
    render(
      <AppProvider routes={routes} config={{ confirmLeave: AppDialog }}>
        <Prompt text="first" when />
        <RouterView />
      </AppProvider>,
    );
    goTo("/other");
    expect(asked()).not.toBeNull();
    expect(window.confirm).not.toHaveBeenCalled();
  });
});
