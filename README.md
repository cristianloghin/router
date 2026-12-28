# `@mikrostack/router`

A React library that unifies browser routing and **workspace** navigation — independent view sessions with their own auth rules, lifecycle, and communication channel — into one coherent API.

## Table of Contents

- [Why this library](#why-this-library)
- [Installation](#installation)
- [Quick start](#quick-start)
- [Routing](#routing)
  - [defineRoutes](#defineroutes)
  - [AppProvider](#appprovider)
  - [RouterView](#routerview)
  - [Link](#link)
  - [useLink: any element as a link](#uselink-any-element-as-a-link)
  - [useBackLink](#usebacklink)
  - [Redirects](#redirects)
  - [Typed queries](#typed-queries)
  - [Nested routes](#nested-routes)
  - [Dynamic params](#dynamic-params)
  - [Wildcard routes](#wildcard-routes)
  - [Lazy components](#lazy-components)
  - [Error boundaries](#error-boundaries)
  - [Serving from a sub-path](#serving-from-a-sub-path)
  - [Route guards](#route-guards)
  - [notFound()](#notfound)
- [Router hooks](#router-hooks)
  - [useNavigation](#usenavigation)
  - [useLocation](#uselocation)
  - [useRoute](#useroute)
  - [useParams](#useparams)
  - [useSearchParams](#usesearchparams)
  - [useQueryState](#usequerystate)
  - [useMeta](#usemeta)
  - [useDirty](#usedirty)
  - [usePrompt](#useprompt)
- [Unsaved changes](#unsaved-changes)
- [Navigating without a click](#navigating-without-a-click)
- [Workspaces](#workspaces)
  - [defineWorkspaces](#defineworkspaces)
  - [Auth rules](#auth-rules)
  - [Adapter types](#adapter-types)
  - [Container components](#container-components)
  - [useWorkspaces](#useworkspaces)
  - [useWorkspaceActions](#useworkspaceactions)
  - [useWorkspace](#useworkspace)
  - [useWorkspaceChannel](#useworkspacechannel)
  - [Channel messaging](#channel-messaging)
  - [Param schemas](#param-schemas)
- [Full TypeScript types](#full-typescript-types)
- [API reference](#api-reference)

---

## Why this library

Most React apps that grow beyond simple page navigation end up combining a router with some form of multi-panel view management — tabs, drawers, or full-page overlays. These two concerns are almost always implemented separately, which creates persistent structural problems:

- Two navigation systems that can silently diverge (browser URL vs. open panels)
- Callers responsible for calling `navigate()` after every workspace mutation
- No type safety between route/workspace keys and their param shapes
- No real history stack — back-navigation requires manual `setPrevious` refs
- Param serialization (arrays, numbers, booleans) repeated in every component
- Auth enforcement ad-hoc in each component, bypassed on direct URL access
- No isolation between workspaces — anything can call anything

`@mikrostack/router` treats routes and workspaces as two node types in a single navigation graph. Both are declared once, both write to the same URL, both participate in the same history stack. Navigation is owned by the library, not the caller.

---

## Installation

```sh
npm install @mikrostack/router
```

**Peer dependencies:**

```sh
npm install react react-dom @mikrostack/chbus
```

Requires `@mikrostack/chbus` `>=0.4.0 <0.8.0`.

---

## Quick start

```tsx
import React from "react";
import { AppProvider, RouterView, Workspaces, Link, defineRoutes, defineWorkspaces } from "@mikrostack/router";

const routes = defineRoutes({
  "/":        { component: Home },
  "/about":   { component: About },
  "/settings":{ component: Settings },
});

const workspaces = defineWorkspaces({
  cameraFeed: { component: CameraFeed },
});

function App() {
  return (
    <AppProvider routes={routes} workspaces={workspaces} config={{ adapter: "stack" }}>
      <nav>
        <Link to="/">Home</Link>
        <Link to="/about">About</Link>
      </nav>
      <RouterView />
      <Workspaces />
    </AppProvider>
  );
}
```

---

## Routing

### `defineRoutes`

Declares the route map. Keys are path patterns — they become the URL structure and the TypeScript type source of truth for params.

```tsx
const routes = defineRoutes({
  "/":                 { component: Home },
  "/users/:id":        { component: UserDetail },
  "/settings":         { component: SettingsLayout, index: SettingsIndex },
  "/settings/profile": { component: ProfileSettings },
  "/files/*":          { component: FileExplorer },
  "/profile":          { redirect: "/settings/profile" },
});
```

Each entry is checked against its own key: a component or guard that reads a
param the path lacks is a compile error, and so is a redirect to a route that
does not exist. Pass the map as a literal, as above, for the keys to survive.

Rules:
- All keys must start with `/`
- `:param` segments are extracted into typed props
- `*` wildcard matches everything after the prefix (always the last segment)
- Parent–child nesting is inferred automatically from path prefixes

### `AppProvider`

The single root provider. Must wrap your entire application.

```tsx
<AppProvider
  routes={routes}
  workspaces={workspaces}        // optional — omit to use the library as a plain router
  config={{
    adapter: "stack",            // workspace layout adapter
    defaultLoading: <Spinner />, // global loading fallback
    defaultError: ErrorPage,     // global error fallback
    auth: {
      isAuthenticated: () => authStore.isLoggedIn,
    },
    onNavigate: (event) => analytics.track(event),
    onBeforeNavigate: (event) => {
      if (needsConfirmation) event.cancel();
    },
  }}
  meta={{ theme: "dark" }}       // app-wide metadata (accessible via useMeta)
>
  {children}
</AppProvider>
```

**`AppConfig` options:**

| Option | Type | Default | Description |
|---|---|---|---|
| `adapter` | `"auto" \| "stack" \| "swipe" \| "tabs"` | `"auto"` | Workspace layout adapter. `auto` picks `swipe` on coarse pointers, otherwise `stack` (never `tabs`). |
| `maxWorkspaces` | `number` | `10` | Maximum total open workspaces across all templates. |
| `persist` | `{ version: number }` | off | Persist workspace state in `localStorage` — open workspaces survive a full app restart (e.g. a PWA being closed and reopened). Bumping `version` invalidates old persisted state. Templates opt out per-type via `persistent: false`. |
| `defaultLoading` | `React.ComponentType \| React.ReactNode` | `null` | Fallback shown during route/lazy load suspense |
| `defaultError` | `React.ComponentType<RouteErrorProps>` | Built-in | Fallback shown when a route throws |
| `auth.isAuthenticated` | `() => boolean \| Promise<boolean>` | `() => false` | Used by `authenticated` workspace auth rules |
| `basePath` | `string` | `""` | Sub-path the whole app is served from, e.g. `"/Planner"`. Stripped when reading the URL and prepended when writing it, so route keys stay absolute from `/`. See [Serving from a sub-path](#serving-from-a-sub-path). |
| `workspaceBasePath` | `string` | `"/workspace"` | URL prefix for workspace paths, *within* the app (composes under `basePath`) |
| `onNavigate` | `(event: NavigationEvent) => void` | — | Called after every navigation |
| `confirmLeave` | `React.ComponentType<ConfirmLeaveProps>` | the browser's `confirm()` | The dialog shown before leaving unsaved work. See [Unsaved changes](#unsaved-changes). |
| `onBeforeNavigate` | `(event & { cancel }) => void` | — | Called before navigation; `cancel()` blocks it. For unsaved work use `useDirty` instead |

**`AppProvider` props (outside `config`):**

| Prop | Type | Default | Description |
|---|---|---|---|
| `bus` | `Bus` | auto-created | External `@mikrostack/chbus` bus for channel observability |

### `RouterView`

Renders the matched route chain at the current URL. Place it wherever you want page content to appear.

```tsx
<RouterView
  fallback={<NotFoundPage />}     // shown when no route matches (ReactNode or ComponentType)
  scrollRestoration="restore"     // "top" (default) | "restore"
/>
```

### `Link`

Type-safe navigation link. Supports all standard anchor attributes.

```tsx
<Link to="/settings">Settings</Link>
<Link to="/users/:id" params={{ id: "42" }}>View user</Link>
<Link to="/search" search={{ q: "router", page: 2 }}>Search</Link>
<Link to="/settings" replace state={{ from: "home" }}>Settings</Link>

// External links — rendered as a plain <a>
<Link href="https://example.com">External</Link>
```

`to` is a route key, never a finished URL: params go in `params` and the query
in `search`. Both are encoded for you, so an id of `1/edit` stays one path
segment. Once your routes are [registered](#full-typescript-types), all three
are checked — an unknown route, a missing param or a query key the route does
not declare won't compile.

In `search`, arrays repeat the key and `undefined` leaves it out of the URL.

The link to the page being shown gets `aria-current="page"`. That means the
same params, and the same value for every query key the link names:

```tsx
<Link to="/cameras" search={{ site: undefined }}>All</Link>       {/* current when there is no ?site */}
<Link to="/cameras" search={{ site: "North" }}>North</Link>       {/* current on ?site=North */}
```

`activeClassName` is broader: it matches the route pattern whatever the
params, and stays on for child routes. `exactActiveClassName` leaves out the
children.

The `href` escape hatch renders whatever you give it, with one exception:
`javascript:` and `data:` URLs are dropped and the anchor renders without an
`href`. React only warns about those; they still execute on click.

### `useLink`: any element as a link

Most calls to a `navigate()` function are click handlers on things that are
not anchors: cards, table rows, menu items. Make them links instead. `useLink`
takes the same arguments as `Link` and returns the props to spread:

```tsx
function WallCard({ wall }: { wall: Wall }) {
  const link = useLink("/walls/:id", { params: { id: wall.id }, search: { mode: "live" } });
  return <div className="card" {...link}>{wall.name}</div>;
}
```

The element can be focused, follows Enter, opens a new tab on middle-click and
on Ctrl/Cmd-click, and is announced as a link. Controls inside it — a delete
button, a checkbox, a video player, another link — keep their clicks to
themselves, and selecting its text to copy it does not follow the link.

It is a hook, so a list needs a component per item, as above.

Two things only a real `<a>` can do: the context menu's *Open in new tab* and
the URL preview on hover. Prefer `Link` where the layout allows. For a **table
row**, use both. A `<tr>` announced as a link is no longer a row to a screen
reader, so put a `Link` in the main cell and give the row only the mouse
handlers:

```tsx
function WallRow({ wall }: { wall: Wall }) {
  const { onClick, onAuxClick, onMouseDown } = useLink("/walls/:id", { params: { id: wall.id } });
  return (
    <tr onClick={onClick} onAuxClick={onAuxClick} onMouseDown={onMouseDown}>
      <td><Link to="/walls/:id" params={{ id: wall.id }}>{wall.name}</Link></td>
      <td><button onClick={() => remove(wall.id)}>Delete</button></td>
    </tr>
  );
}
```

### `useBackLink`

A Back control that is a real link:

```tsx
const back = useBackLink({ fallback: "/walls" });
return <a {...back}>Back</a>;
```

Its `href` is the previous entry, with the query it had, and a click goes back
to it, so filters survive and the browser's forward button still works. When
there is nothing to go back to — a deep link, a new tab — it leads to
`fallback` and replaces the current entry.

A fallback that takes params or a query is written with
[`link()`](#navigating-without-a-click):
`fallback: link("/walls/:id", { params: { id } })`.

### Redirects

A route can lead somewhere else instead of rendering:

```tsx
defineRoutes({
  "/":               { redirect: "/walls" },
  "/find":           { redirect: { to: "/search", search: { q: "" } } },
  "/monitoring/:id": { redirect: ({ id }) => ({ to: "/walls/:id", params: { id } }) },
  "/walls":          { component: Walls },
  "/walls/:id":      { component: Wall },
  "/search":         { component: Search, query: searchQuery },
});
```

Targets are checked against the map's own keys. A redirect applies on every
way in — links, a cold load, back/forward — and never adds a history entry of
its own. It is followed before guards and the question about unsaved changes,
which only see the final route. The query of the original URL is not carried over.

A route has either a `redirect` or a `component`. Redirects that lead back to
themselves go nowhere: the app stays where it is (on the loading state for a
cold load), and the console names the cycle in development.

### Typed queries

Declare a route's query next to its component, and it arrives as a prop:

```tsx
const searchQuery = defineQuery({
  q:    { type: "string" },
  page: { type: "number", default: 1 },
});

function Search({ query }: RouteProps<"/search", typeof searchQuery>) {
  // query.q    → string | undefined   (no default — may be absent)
  // query.page → number               (default declared)
}

defineRoutes({
  "/search": { component: Search, query: searchQuery },
});
```

The same declaration checks every link's `search`. To *change* the query of
the route you are on, pass the schema to
[`useQueryState`](#usequerystate) — `const [, setQuery] = useQueryState(searchQuery)`.

`RouteProps` takes the path and, if the route has one, the type of its query
schema. Components written inline in the map get their `params` typed without
it, but one that reads `query` needs the annotation:

```tsx
"/search": {
  component: ({ query }: RouteProps<"/search", typeof searchQuery>) => <Results q={query.q} />,
  query: searchQuery,
},
```

A route accepts only the query keys it declares itself. When child routes
share a layout's query, give them the same schema, or spread it into theirs.

### Nested routes

Parent–child relationships are inferred from path prefixes. A parent route receives its matched child as the `outlet` prop.

Nesting has no depth limit, and both features work at any level: a parametric
route may declare an `index`, and a layout receives the params its *own*
pattern declares even while a deeper child is on screen — `/videowalls/:id`
knows its `id` while `/videowalls/:id/live/:cameraId` is rendering. Layouts are
not remounted as the user moves between their children.

```tsx
const routes = defineRoutes({
  "/settings":          { component: SettingsLayout, index: SettingsIndex },
  "/settings/profile":  { component: ProfileSettings },
  "/settings/security": { component: SecuritySettings },
});

function SettingsLayout({ outlet }: RouteProps<"/settings">) {
  return (
    <div>
      <nav>
        <Link to="/settings/profile">Profile</Link>
        <Link to="/settings/security">Security</Link>
      </nav>
      {outlet}   {/* renders ProfileSettings or SecuritySettings */}
    </div>
  );
}
```

When `/settings` is matched exactly, the `index` component renders as the outlet. Parent layouts are **not remounted** when navigating between child routes.

To suppress automatic parent inference for a route:

```tsx
defineRoutes({
  "/settings":              { component: SettingsLayout },
  "/settings/standalone":   { component: Standalone, parent: null }, // no nesting
});
```

### Dynamic params

```tsx
defineRoutes({
  "/users/:id":          { component: UserDetail },
  "/posts/:slug/comments/:commentId": { component: CommentDetail },
});

function UserDetail({ params }: RouteProps<"/users/:id">) {
  // params.id is typed as string
  return <div>User {params.id}</div>;
}
```

### Wildcard routes

```tsx
defineRoutes({
  "/files/*": { component: FileExplorer },
});

function FileExplorer({ params }: RouteProps<"/files/*">) {
  const filePath = params["*"]; // e.g. "docs/readme.md"
  return <div>{filePath}</div>;
}

<Link to="/files/*" params={{ "*": "docs/readme.md" }}>readme</Link>
```

### Lazy components

Pass a `React.lazy()` component directly — `RouterView` wraps it in a `Suspense` boundary automatically.

```tsx
const UserDetail = React.lazy(() => import("./pages/UserDetail"));

defineRoutes({
  "/users/:id": {
    component: UserDetail,
    loading: <div>Loading…</div>,   // or: loading: LoadingSpinner
  },
});
```

The loading fallback resolution order: route `loading` → `AppProvider` `defaultLoading` → `null`.

### Error boundaries

Each route has an independent error boundary. An error in a child route does not affect the parent layout.

```tsx
defineRoutes({
  "/dashboard": {
    component: Dashboard,
    error: ({ error, reset }) => (
      <div>
        <p>Failed: {error.message}</p>
        <button onClick={reset}>Retry</button>
      </div>
    ),
  },
});
```

The error fallback resolution order: route `error` → `AppProvider` `defaultError` → built-in minimal display.

### Serving from a sub-path

Apps deployed somewhere other than the domain root — `https://example.com/Planner/`
rather than `https://example.com/` — set `basePath`:

```tsx
<AppProvider routes={routes} config={{ basePath: "/Planner" }}>
```

Route keys stay absolute from `/` regardless of where the app is mounted, so
nothing else in your app changes:

```tsx
const routes = defineRoutes({
  "/": { component: Dashboard },   // → https://example.com/Planner
  "/day": { component: DayView },  // → https://example.com/Planner/day
});

<Link to="/day">Day</Link>         // still "/day"; renders href="/Planner/day"
```

The base is stripped when the router reads the URL and prepended when it
writes it, so every path you pass to `Link`, `link()`, `useParams()` or a
route key is base-free. Links still render a real URL in `href`, so
middle-click, "copy link address" and the browser's hover preview all work.

`workspaceBasePath` composes underneath it — with both defaults in play a
workspace URL is `https://example.com/Planner/workspace/{template}/{id}`.

Trailing slashes are normalised (`"/Planner/"` and `"/Planner"` are the same),
and `""` or `"/"` mean "served from the root" — the default.

> Your server must rewrite unknown paths under the base to the app's
> `index.html`, exactly as it would at the root. `basePath` handles the
> client-side half only.

### Route guards

Return `false` to block navigation, a string to redirect, or `true` to allow.

```tsx
defineRoutes({
  "/admin": {
    component: AdminPanel,
    guard: async (params, context) => {
      const ok = await authService.checkAdmin();
      return ok ? true : "/login";
    },
  },
});
```

Guards run on **every** way into a route: a link, a cold load straight
onto the route (a deep link, a bookmark, a PWA launch), and the browser's own
back/forward.

The cold-load case is the one with a visible difference, because there is no
previous page to hold on screen while an async guard resolves:

| Verdict | What renders |
|---|---|
| pending (a promise still in flight) | the route's own `loading`, else `defaultLoading`, else nothing |
| `true` | the route |
| a string | the redirect target |
| `false` | the `RouterView` `fallback` — the same thing an unknown URL renders |

A `false` verdict on a cold load has nowhere to stay put, so it renders the
fallback rather than a blank screen; "you may not see this" and "this does not
exist" are deliberately indistinguishable. If you want somewhere specific to
land, return a redirect string instead.

On a browser back/forward there *is* a route on screen, so nothing new
renders: the router simply withholds the commit until the guard settles, and a
refused move restores the address bar.

### `notFound()`

Throw `notFound()` from inside a route component to signal a 404. It throws a sentinel caught by the router's internal boundary, which renders the `RouterView` fallback.

```tsx
import { notFound } from "@mikrostack/router";

function UserDetail({ params }: RouteProps<"/users/:id">) {
  const user = use(fetchUser(params.id));
  if (!user) notFound();
  return <div>{user.name}</div>;
}
```

---

## Router hooks

### `useNavigation`

```tsx
const { back, buildPath } = useNavigation();
```

| Method | Signature | Description |
|---|---|---|
| `back` | `() => void` | Go to the previous history entry. For a control the user clicks, prefer [`useBackLink`](#usebacklink). |
| `buildPath` | `(pattern: string, params?) => string` | Interpolate a path pattern with params (values are URL-encoded) |
| `navigate` | `(to: string, options?) => void` | **Deprecated** — see below |

`navigate(to, { params, replace, state })` still works, but accepts any string
without checking it. Use [`useLink`](#uselink-any-element-as-a-link) or `Link`
where the user clicks something, and
[`go(link(…))`](#navigating-without-a-click) where nothing is clicked.

### `useLocation`

```tsx
function Header() {
  const { path, searchParams, inWorkspace, canGoBack, isTransitioning } = useLocation();

  return (
    <div>
      <span>Current path: {path}</span>
      {canGoBack && <button onClick={back}>Back</button>}
      {isTransitioning && <Spinner />}
    </div>
  );
}
```

| Property | Type | Description |
|---|---|---|
| `path` | `string` | Current pathname |
| `searchParams` | `URLSearchParams` | Current query string |
| `inWorkspace` | `boolean` | Whether current URL is a workspace URL |
| `canGoBack` | `boolean` | Whether `back()` would navigate |
| `isTransitioning` | `boolean` | Whether a navigation transition is in progress |

### `useRoute`

Returns match status for a specific route pattern relative to the current URL.

```tsx
function NavLink({ to, children }: { to: string; children: React.ReactNode }) {
  const { matched, exact } = useRoute(to);
  return (
    <a href={to} aria-current={exact ? "page" : matched ? "true" : undefined}>
      {children}
    </a>
  );
}
```

| Property | Type | Description |
|---|---|---|
| `matched` | `boolean` | Current path is this route or a descendant |
| `exact` | `boolean` | Current path is exactly this route |
| `params` | `ExtractParams<TPath>` | Matched params (typed from the pattern) |

### `useParams`

Returns the current route's path params. Pass the route pattern to get typed params.

```tsx
function UserDetail() {
  const { id } = useParams("/users/:id");
  // id is typed as string
  return <div>User {id}</div>;
}
```

Inside a `RouterView`, `useRoute` and `useParams` describe the route being
*rendered*. Route changes commit through a transition, so while a new route
loads the previous one is still on screen and the URL has already moved on; a
mounted route keeps seeing its own params throughout. Outside a view — a nav
bar, a breadcrumb — they follow the URL, the same as `useLocation().path`.

### `useSearchParams`

Returns the current `URLSearchParams` and a setter (tuple), re-rendering on changes.

```tsx
function SearchResults() {
  const [searchParams, setSearchParams] = useSearchParams();
  const query = searchParams.get("q") ?? "";

  const setTab = () => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.set("tab", "results");
      return next;
    });
  };

  return <div>Results for: {query}</div>;
}
```

`setSearchParams` *replaces* the current history entry, so it changes the query
without adding a back step — it is for mutating the query of the route you are
already on. To land on a different route with a query already set, put it on
the link instead: `<Link to="/search" search={{ q: "router" }}>`.

### `useQueryState`

Typed, serialized URL query state. Handles `string`, `number`, `boolean`, `string[]`, and `number[]`.

A route that declares its [`query`](#typed-queries) receives it as a prop; use
this hook with the same schema to change it, or on its own anywhere else.

```tsx
function FilterPanel() {
  const [filters, setFilters] = useQueryState({
    page:   { type: "number",   default: 1 },
    active: { type: "boolean",  default: true },
    tags:   { type: "string[]" },
    limit:  { type: "number",   default: 20 },
  });

  // filters.page   → number              (default declared)
  // filters.active → boolean             (default declared)
  // filters.tags   → string[] | undefined  (no default — may be absent)

  return (
    <button onClick={() => setFilters({ page: filters.page + 1 })}>
      Next page
    </button>
  );
}
```

**Declaring a `default` is what makes a key required.** Without one, an absent
param yields no value, and the key is typed optional and omitted from the
returned object — `"tags" in filters` is `false`, not `tags === undefined`.

`default` also accepts a **thunk**, called at read time. That is the only way
to express a default no static literal can:

```tsx
const [{ date, allDay }] = useQueryState({
  date:   { type: "string",  default: () => todayISO() },  // date   → string
  allDay: { type: "boolean" },                             // allDay → boolean | undefined
});
```

A thunk default is served on read but not written to the URL — the address bar
stays clean until something calls the setter.

`setFilters` merges with the current state (partial update). Array values are serialized as repeated query params (`?tags=a&tags=b`).

### `useMeta`

Read and update app-wide metadata passed to `AppProvider` via the `meta` prop.

```tsx
// In AppProvider:
<AppProvider meta={{ title: "My App", theme: "dark" }} ...>

// In any component:
function ThemeToggle() {
  const [meta, setMeta] = useMeta<{ theme: string }>();
  return (
    <button onClick={() => setMeta({ theme: meta.theme === "dark" ? "light" : "dark" })}>
      Toggle theme
    </button>
  );
}
```

### `useDirty`

Reports that a component holds unsaved changes. The user is then asked before
leaving, by a dialog you own (see [Unsaved changes](#unsaved-changes)).

```tsx
const markSaved = useDirty(isDirty, { save });
```

### `usePrompt`

> Deprecated. Use `useDirty`: it asks only when the unsaved work would be
> lost, and the dialog is yours.

`usePrompt("Leave?", isDirty)` asks before *any* route change while the
condition is true. It uses the browser's `confirm()` with your text, or the
app's `confirmLeave` dialog once there is one.

---

## Unsaved changes

A component reports the fact; the route map says how to ask about it.

```tsx
function EditWall({ params }: RouteProps<"/walls/:id/edit">) {
  const form = useWallForm(params.id);
  useDirty(form.isDirty, { save: form.save });
  return <form>…</form>;
}

// Once for the app…
<AppProvider routes={routes} config={{ confirmLeave: UnsavedChanges }}>

// …or for one route and everything nested in it. The nearest one wins.
defineRoutes({
  "/walls/:id/edit": { component: EditWall, confirmLeave: UnsavedWall },
});
```

Any number of components can report. Without a `confirmLeave`, the browser's
own `confirm()` asks.

### What asks

Leaving does: a link, `go()`, `back()`, and the browser's own back and forward,
which in an installed PWA includes Android's back button and the iOS edge
swipe. While the dialog is open the page and the address bar stay put; the
navigation then goes ahead or is dropped, and the forward history survives
either way. Closing or reloading the tab shows the browser's own warning, which
no site can replace.

"Leaving" means leaving the route the reporting component renders under:

| Navigation | Asks? |
|---|---|
| To another route | yes |
| Same route, other params (`/walls/1` → `/walls/2`) | yes |
| Between children of a layout, when the *layout* reports | no |
| Only the query changes | no |
| Opening a workspace, or closing it back to the page beneath | no |

So report from the component whose work would be lost. A component outside
`RouterView`, or inside a workspace, is never left by navigating; it only gets
the tab-close warning.

### The dialog

```tsx
function UnsavedChanges({ to, stay, discard, save, isSaving }: ConfirmLeaveProps) {
  const ref = useRef<HTMLDialogElement>(null);
  // A layout effect, so that closing can return focus before the element goes.
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  return (
    <dialog ref={ref} onCancel={stay}>
      <p>Leave without saving?</p>
      <button onClick={stay}>Keep editing</button>
      <button onClick={discard}>Discard</button>
      {save && <button onClick={save} disabled={isSaving}>Save and leave</button>}
    </dialog>
  );
}
```

| Prop | Meaning |
|---|---|
| `to` | where the user is heading: a path with its query |
| `stay()` | don't leave |
| `discard()` | leave without saving |
| `save()` | save, then leave. `undefined` unless everything unsaved can be saved |
| `isSaving` | true until the save has finished |

It renders beside `RouterView`'s page, so it sees the same contexts. With a
library dialog that closes itself on every button (Radix's
`AlertDialog.Action`, for one), prevent that on Save: a close that calls
`stay()` while the save is running means "never mind".

### Saving

`save` returns, or resolves to, **whether it saved**. On `false`, or when it
rejects, the user stays on the page. TypeScript insists on the answer, because
a submit handler that returns early on an invalid form would otherwise look
like a success.

Leaving straight after your own Save button is the other half. At that moment
React has not rendered `isDirty` as false yet, so say it with the function
`useDirty` returns:

```tsx
const markSaved = useDirty(isDirty, { save });

async function submit() {
  if (!(await save())) return;
  markSaved();
  go(link("/walls"));
}
```

It holds until the component next renders dirty, so later edits are protected
again.

---

## Navigating without a click

Sometimes there is nothing to turn into a link: a command palette, a service
layer, a target only known at runtime. `link()` builds a target as a value,
and `go()` navigates to it. Both work outside React.

```tsx
import { go, link } from "@mikrostack/router";

go(link("/login", { replace: true }));
go(link("/users/:id", { params: { id: "42" } }));
go(link("/search", { search: { q: "router" }, state: { from: "palette" } }));
```

`link()` takes the same arguments as `Link` and `useLink`, and is checked the
same way. `go()` accepts nothing but its result, so an unchecked path cannot
slip in. Inside `defineRoutes`, write targets as plain values instead
(`{ to: "/walls/:id", params: { id } }`): they are checked against the map
itself.

| Option | Type | Description |
|---|---|---|
| `params` | per route | Values for the `:param` and `*` segments of the route |
| `search` | per route | The destination's query |
| `replace` | `boolean` | Replace the current history entry instead of adding one |
| `state` | `Record<string, unknown>` | Attached to the history entry. The router merges its own `__mksRouterIndex` key into the same object to track back/forward; leave that key alone. |

> `go()` does nothing until an `AppProvider` has mounted; in development it
> says so in the console.

Param values are URL-encoded, so one containing `/`, `?` or `#` stays one path
segment instead of restructuring the URL — an id of `1/edit` becomes
`1%2Fedit`. `useParams()` decodes on the way back, so it reports the value you
passed in. The same applies to workspace URLs.

A route matches on the pathname alone: after following a link to `/search`
with a query, `useLocation().path` reads `/search`, and the query is in
`searchParams`.

The older `navigate()` export still works but is deprecated: it accepts any
string without checking it.

---

## Workspaces

Workspaces are persistent, URL-addressable view instances managed by a layout adapter. Unlike routes (one instance per path), multiple workspaces can be open simultaneously, each with its own URL, params, and auth state.

### `defineWorkspaces`

```tsx
const workspaces = defineWorkspaces({
  cameraFeed: {
    component: CameraFeedComponent,
    auth: { type: "authenticated" },
    maxInstances: 4,
    schema: {
      cameraId: "string",
      quality:  "number",
    },
  },

  publicReport: {
    component: ReportViewer,
    auth: { type: "public" },
  },

  timeLimitedPreview: {
    component: PreviewComponent,
    auth: { type: "time-limited", expiresAt: () => sessionExpiresAt },
  },
});
```

**Template options:**

| Option | Type | Description |
|---|---|---|
| `component` | `React.ComponentType<WorkspaceComponentProps>` | The component rendered for this workspace |
| `auth` | `WorkspaceAuthRule` | Access control rule (default: `{ type: "public" }`) |
| `maxInstances` | `number` | Maximum number of simultaneously open instances |
| `schema` | `Record<string, ParamType>` | Single source of truth for params: drives URL serialization **and** the TypeScript param types |
| `persistent` | `boolean` (default `true`) | Whether instances survive an app restart when `config.persist` is enabled. Set `false` for ephemeral templates (a scratchpad); leave on for durable ones (a report). |
| `defaultTitle` | `string \| ((params) => string)` | Default title if none provided to `open()` |

**The schema is schema-first:** `workspace.params` in the component, and the `params` arguments to `open()`/`updateParams()`, are *inferred* from `schema` — declare the shape once, no separate params type and no casts. `cameraFeed` above gives `params: { cameraId: string; quality: number }` everywhere. Templates without a schema get loosely typed string params.

**Params are identity.** `open()` dedupes by default: a live workspace with the same template and deep-equal params is focused instead of duplicated (see [`useWorkspaceActions`](#useworkspaceactions)). Design your `schema` so params identify *which* workspace this is — never put view-state (zoom level, scroll position, selected tab) in params, or two logically-identical workspaces will silently count as different ones.

### Auth rules

> **Workspace auth is client-side gating, not security.** `time-limited` runs
> against the client's own clock, `credential` and `custom` are functions your
> app supplies, and `auth.granted` lives in memory and in localStorage, where
> anyone can edit it. Treat these rules as UI affordances — they decide what
> the interface offers, not what a user can obtain. **Any real resource a
> workspace reaches (streams, APIs, files) must be authorized server-side, per
> request.**

Auth is evaluated before `open()` proceeds, when a workspace URL is accessed
directly (e.g. in a new tab), and again for every workspace brought back by
persistence on reload. Failed auth rejects the `open()` promise with a
`WorkspaceError`.

**Grants are never persisted.** A workspace restored from storage always comes
back ungranted and has its rule re-run, so an expired `time-limited` window
does not survive a reload and a hand-edited `granted: true` in localStorage
buys nothing. Restored `credential` workspaces stay ungranted and are *not*
prompted — a background workspace must not throw a password dialog on reload;
the `AuthGate` collects credentials when the user actually opens it.

**`credential` fails closed.** If no credential source is reachable — neither
the built-in prompt nor a configured `credentialInput` — the rule returns
`false` rather than validating empty strings.

```tsx
// Public — no auth required
{ type: "public" }

// Requires AppProvider auth.isAuthenticated() to return true
{ type: "authenticated" }

// Time-limited — fails after expiresAt
{ type: "time-limited", expiresAt: 1735689600000 }       // Unix timestamp
{ type: "time-limited", expiresAt: () => session.expiry } // dynamic

// Credential — calls validate() with { username, password }
{
  type: "credential",
  validate: async ({ username, password }) => {
    return await authService.check(username, password);
  },
}

// Custom — full control
{
  type: "custom",
  check: async (context) => {
    // context.workspaceId, context.template, context.params, context.isDirectAccess
    return permissions.canAccess(context.template);
  },
}
```

### Adapter types

The adapter controls how workspaces are laid out. Specify via `AppProvider` `config.adapter`:

| Adapter | Value | Behaviour |
|---|---|---|
| Stack | `"stack"` | Workspaces stack on top of each other; only the focused one is visible |
| Swipe | `"swipe"` | Workspaces arranged side-by-side, swiped between on touch devices |
| Browser tabs | `"tabs"` | Each workspace opens in a new browser tab (`window.open`) |
| Auto | `"auto"` | Detects touch devices → `swipe`; otherwise → `stack` |

### Container components

Each adapter has a corresponding container component that renders the open workspaces. The easiest way to use them is `<Workspaces>`, which picks the container matching the active adapter automatically:

```tsx
import { Workspaces } from "@mikrostack/router";

<Workspaces
  renderWorkspace={(workspace, content) => (
    <MyWorkspaceFrame title={workspace.title}>{content}</MyWorkspaceFrame>
  )}
>
  <Dashboard /> {/* the root page */}
</Workspaces>
```

The per-adapter containers are internal — `<Workspaces>` always renders the one matching `config.adapter`, so there is no wrong choice to make.

**Containers are headless.** They inject no buttons or UI copy — wrap each workspace's content in your own chrome with the `renderWorkspace` prop (`(workspace, content) => ReactNode`, default: renders `content` bare) and drive focus/close from your chrome via `useWorkspaceActions()`.

**`children` as the root page.** Under the swipe adapter, `children` becomes page 0 of the swipe track — the deck starts at your dashboard. Under the stack adapter, `children` renders whenever no workspace URL is focused. Under tabs, `children` renders in the launching tab alongside a strip of open workspaces — a workspace's content renders **only** in its own browser tab, never inline in the launching app, and the launching tab's URL never changes.

**Scroll→URL sync (swipe adapter, on by default).** When a swipe settles on a workspace page, the adapter index updates (without emitting `workspace:focused`) and the URL is *replaced* with that workspace's URL; settling on the root page replaces the URL with the current route path. Settling emits `workspace:current-changed` instead, so `useWorkspaces().current` tracks the deck — it is `null` while the root page is showing. Swiping never pushes history entries, fires navigation events, or triggers `usePrompt`. Programmatic `focus()` smooth-scrolls the deck to the workspace's page, and orientation changes re-snap to the settled page.

**`useWorkspaceContainer()`.** Returns the active container's scroll element (or `null`), so app code can drive the deck imperatively — e.g. scroll home from a workspace-selector overlay:

```tsx
const deck = useWorkspaceContainer();
deck?.scrollTo({ left: 0, behavior: "smooth" });
```

### `useWorkspaces`

Subscribing workspace state. Returns the snapshot `{ workspaces, current, adapterType }` and re-renders on every workspace event. Actions live on [`useWorkspaceActions`](#useworkspaceactions).

```tsx
function WorkspaceList() {
  const { workspaces, current } = useWorkspaces();
  const { focus, close } = useWorkspaceActions();

  return (
    <div>
      {workspaces.map((ws) => (
        <div key={ws.id} data-active={ws.id === current?.id}>
          <span>{ws.title}</span>
          <button onClick={() => focus(ws.id)}>Focus</button>
          <button onClick={() => close(ws.id)}>Close</button>
        </div>
      ))}
    </div>
  );
}
```

**State:**

| Property | Type | Description |
|---|---|---|
| `workspaces` | `WorkspaceDescriptor[]` | All currently open workspaces |
| `current` | `WorkspaceDescriptor \| null` | The currently focused workspace |
| `adapterType` | `"stack" \| "swipe" \| "tabs"` | The active adapter type (constant; rides in the snapshot for convenience) |

With registered workspaces (see [Full TypeScript types](#full-typescript-types)), `workspaces` is a discriminated union over your templates — comparing `template` narrows `params`, including through `.filter()`:

```tsx
const walls = workspaces.filter((w) => w.template === "wall");
// walls[i].params is typed per the "wall" schema — no casts
```

**Selector form** — `useWorkspaces(selector, isEqual?)` returns only the selected slice and skips re-renders while `isEqual` (default `Object.is`) considers it unchanged:

```tsx
const count = useWorkspaces((s) => s.workspaces.length); // re-renders only when the count changes
```

> **Footgun:** a selector that returns a fresh array/object each call (e.g. `s => s.workspaces.filter(...)`) never compares equal under the default `Object.is`, so it skips nothing. Pass the exported `shallowEqual` when deriving collections:
>
> ```tsx
> import { shallowEqual } from "@mikrostack/router";
>
> const wallIds = useWorkspaces(
>   (s) => s.workspaces.filter((w) => w.template === "wall").map((w) => w.id),
>   shallowEqual,
> );
> ```

### `useWorkspaceActions`

Non-subscribing workspace actions — never causes a re-render, and the returned object is referentially stable (safe in effect deps). Use it in components that only *do* things (toolbars, launch buttons) so they don't re-render on every workspace event.

```tsx
function OpenCameraButton() {
  const { open } = useWorkspaceActions(); // this component never re-renders on workspace events

  const handleOpen = async () => {
    try {
      const descriptor = await open({
        template: "cameraFeed",
        title: "Camera 1",
        params: { cameraId: "cam-001", quality: 1080 },
      });
      console.log("Opened:", descriptor.id);
    } catch (err) {
      if (err instanceof WorkspaceError) {
        console.error(err.code); // "AUTH_FAILED" | "MAX_INSTANCES_REACHED" | ...
      }
    }
  };

  return <button onClick={handleOpen}>Open Camera</button>;
}
```

`open()` has focus-or-open semantics — the semantics of browser named windows and editor tabs. Calling it twice with the same template and params focuses the existing workspace and resolves with its descriptor instead of opening a duplicate, so callers never need to hand-roll find → focus-else-open. On a match, `title` is ignored (the existing workspace keeps its own), while `origin` is still honored — the launching route drops out of history either way.

**Methods:**

| Method | Signature | Description |
|---|---|---|
| `open` | `(input) => Promise<WorkspaceDescriptor>` | Focus-or-open: if a live workspace has the same template and deep-equal params (arrays order-sensitive), it is focused and returned — `title` is ignored on match, but `origin` is still honored (it's a navigation directive, not workspace state). Otherwise opens a new instance; rejects with `WorkspaceError` on auth failure or limit exceeded. `input.origin` (optional route path) installs a different background route first, replacing the current history entry — use it when the launching page (e.g. a creation form) should not be returned to by close, swipe-to-root, or the browser back button. |
| `focus` | `(id: string) => Promise<WorkspaceDescriptor>` | Focus an open workspace. |
| `close` | `(id: string, autoFocus?: boolean) => Promise<void>` | Close a workspace. Navigates back to the origin route. |
| `updateParams` | `(id, params) => WorkspaceDescriptor` | Update workspace params (partial merge). Replaces the URL only when the workspace is the focused one. |
| `updateTitle` | `(id, title) => WorkspaceDescriptor` | Update the workspace title. |
| `getAll` | `() => WorkspaceDescriptor[]` | Non-reactive read of all open workspaces — for handler-time reads, not rendering. |
| `getCurrent` | `() => WorkspaceDescriptor \| null` | Non-reactive read of the focused workspace — for handler-time reads, not rendering. |

### `useWorkspace`

Returns reactive state for a single workspace by ID.

```tsx
function WorkspacePanel({ id }: { id: string }) {
  const result = useWorkspace(id);
  if (!result) return null;

  const { workspace, params } = result;
  return <div>{workspace.title}</div>;
}
```

Returns `null` when the workspace is not open. Channels are not exposed here — the workspace side receives its channel via component props, the root side uses `useWorkspaceChannel(id)`.

### `useWorkspaceChannel`

Returns the root side of the communication channel for a workspace.

```tsx
function RootController({ wsId }: { wsId: string }) {
  const channel = useWorkspaceChannel(wsId);

  useEffect(() => {
    if (!channel) return;

    // Listen for messages from the workspace
    return channel.inbound.on("status-update", (payload) => {
      console.log("Workspace says:", payload);
    });
  }, [channel]);

  const sendCommand = () => {
    channel?.outbound.emit("take-snapshot", { quality: "high" });
  };

  return <button onClick={sendCommand}>Take Snapshot</button>;
}
```

Returns `null` when the workspace is not open.

### Channel messaging

Each open workspace gets a pair of bidirectional channels:

- **Root side** (`useWorkspaceChannel`): `outbound` sends to workspace, `inbound` receives from workspace
- **Workspace side** (`WorkspaceComponentProps.channel`): `outbound` sends to root, `inbound` receives from root

```tsx
// Workspace component
function CameraFeed({ workspace, channel }: WorkspaceComponentProps) {
  useEffect(() => {
    // Receive commands from root
    return channel.inbound.on("take-snapshot", async (payload) => {
      const snapshot = await captureFrame();
      // Send result back to root
      channel.outbound.emit("snapshot-ready", { url: snapshot.url });
    });
  }, [channel]);

  return <video ref={videoRef} />;
}

// Root side
function App() {
  const { workspaces } = useWorkspaces();
  const wsId = workspaces[0]?.id ?? "";
  const channel = useWorkspaceChannel(wsId);

  const takeSnapshot = () => {
    channel?.outbound.emit("take-snapshot", { quality: "high" });
  };

  useEffect(() => {
    if (!channel) return;
    return channel.inbound.on("snapshot-ready", ({ url }) => {
      console.log("Got snapshot:", url);
    });
  }, [channel]);

  return <button onClick={takeSnapshot}>Snapshot</button>;
}
```

Channels are isolated per workspace instance — messages sent to workspace A cannot be received by workspace B.

For the `tabs` adapter, channels are bridged via `BroadcastChannel`. An external `@mikrostack/chbus` bus can be passed to `AppProvider` via the `bus` prop for observability and debugging.

### Param schemas

Declare a `schema` on the workspace template to enable typed URL serialization. Without a schema, all params are serialized as strings.

```tsx
const workspaces = defineWorkspaces({
  dashboard: {
    component: Dashboard,
    schema: {
      startDate: "string",
      endDate:   "string",
      metrics:   "string[]",   // serialized as repeated params: ?metrics=a&metrics=b
      limit:     "number",
      showGrid:  "boolean",
    },
  },
});

// open() with typed params
await open({
  template: "dashboard",
  title: "Q1 Report",
  params: {
    startDate: "2025-01-01",
    endDate:   "2025-03-31",
    metrics:   ["revenue", "dau"],
    limit:     100,
    showGrid:  true,
  },
});
```

Supported param types: `"string"`, `"number"`, `"boolean"`, `"string[]"`, `"number[]"`.

---

## Full TypeScript types

Register your maps once and every hook is fully typed — route keys, route params, workspace template keys, and workspace params, with no explicit generics at call sites:

```tsx
const routes = defineRoutes({ ... });
const workspaces = defineWorkspaces({
  camera: {
    component: CameraComponent,
    schema: { cameraId: "string" },
  },
  report: {
    component: ReportComponent,
    schema: { reportId: "string", format: "string" },
  },
});

declare module "@mikrostack/router" {
  interface Register {
    routes: typeof routes;
    workspaces: typeof workspaces;
  }
}

// In any component — no generics needed:
const camera = useLink("/camera/:id", { params: { id: "cam-4" } }); // keys, params and query checked
const { open } = useWorkspaceActions();

// Fully typed — template keys and params are checked at compile time
await open({ template: "camera", title: "Cam 1", params: { cameraId: "c1" } });
await open({ template: "report", title: "Report", params: { reportId: "r1", format: "pdf" } });

// Compile error — "unknown" is not a registered template
await open({ template: "unknown", title: "T", params: {} });
```

Without registration, keys are plain strings (no checking). An explicit generic (`useWorkspaceActions<typeof workspaces>()`) also works for one-off typing.

---

## API reference

### Exports

```ts
// Setup
defineRoutes(map)
defineQuery(schema)     // a route's query, typed for its component and its links
defineWorkspaces(map)
AppProvider

// Components
RouterView
Link
Workspaces              // renders the container for the active adapter

// Links
useLink(to, options?)      → props that make any element a link
useBackLink({ fallback })  → the same, for a Back control
link(to, options?)         → a target as a value
go(link)                   // navigate where nothing is clicked; works outside React

// Router hooks
useNavigation()       → { back, buildPath, navigate (deprecated) }
useLocation()         → { path, searchParams, inWorkspace, canGoBack, isTransitioning }
useRoute(pattern)     → { matched, exact, params }
useParams(pattern)    → ExtractParams<pattern>
useSearchParams()     → [URLSearchParams, setSearchParams]
useQueryState(schema) → [state, setState]
useMeta()             → [meta, setMeta]
useDirty(isDirty, { save })  → markSaved()
usePrompt(msg, when)  // deprecated: use useDirty

// Workspace hooks
useWorkspaces()          → { workspaces, current, adapterType }   // subscribing; useWorkspaces(selector, isEqual?) selects a slice
useWorkspaceActions()    → { open, focus, close, updateParams, updateTitle, getAll, getCurrent }   // non-subscribing
useWorkspace(id)         → { workspace, params } | null
useWorkspaceChannel(id)  → { inbound, outbound } | null
useWorkspaceContainer()  → HTMLElement | null   // the active container's scroll element

// Typing (optional, zero-runtime)
Register                 // declare module augmentation with { routes, workspaces }

// Deprecated
navigate(to, options?)  // use useLink, or go(link(…))

// Utilities
notFound()
shallowEqual(a, b)      // one-level equality — pass as isEqual for collection selectors

// Types
WorkspaceError          // extends Error, has .code and .workspaceId
WorkspaceComponentProps // { workspace, channel }
WorkspaceDescriptor     // { id, template, title, params, createdAt, auth }
RouteProps<Path, Query?>  // a route component's props: { params, outlet, query }
RouteComponentProps<P>  // { params: P, outlet }
LinkValue               // what link() returns
LinkElementProps        // what useLink() returns
ConfirmLeaveProps       // what a confirmLeave dialog receives
RouteErrorProps         // { error, reset, path }
```

### `WorkspaceError` codes

| Code | When thrown |
|---|---|
| `AUTH_FAILED` | Auth rule evaluated to false |
| `MAX_INSTANCES_REACHED` | `maxInstances` limit exceeded |
| `MAX_WORKSPACES_REACHED` | Global workspace count limit exceeded |
| `WORKSPACE_NOT_FOUND` | Operation on an ID that is not open |
| `ADAPTER_ERROR` | Unknown template key or adapter-level failure |

### `WorkspaceDescriptor`

```ts
interface WorkspaceDescriptor<TParams = WorkspaceParams> {
  readonly id: string;           // UUID v4
  readonly template: string;     // Template key from defineWorkspaces
  title: string;                 // Display title
  params: TParams;               // Current params
  readonly createdAt: number;    // Unix timestamp (ms)
  readonly auth: {
    type: string;                // Auth rule type
    granted: boolean;            // Always true for open workspaces
  };
}
```
