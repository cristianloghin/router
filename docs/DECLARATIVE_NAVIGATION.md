# Declarative navigation — design proposal

> **Status: proposed.** Direction agreed 2026-12-16; API names and the open
> questions at the end are not settled, and nothing is built. Per house rules
> the design is agreed before code: resolve the open questions, then build in
> the phases below. As each part ships, move its invariants into DEV.md and
> delete it here.

## The principle

**Components report facts; the route map decides where they lead.**

Imperative navigation exists because components issue commands — "go to
`/walls/42`". Almost every such command is a fact in disguise: a row was
activated, a wall was created, the session expired, the form has unsaved
edits. Facts belong to the component. What they *mean* for navigation belongs
to the route map, which is already where this router keeps everything else
about a route.

This is not a pivot. It finishes a thought the router already has:

- `useQueryState` treats the URL as typed state, not a destination.
- `open()` is a domain verb — focus-or-open — and the library owns the
  navigation it implies; callers never follow up with `navigate()`.
- Route guards *answer* with a redirect instead of performing one.
- Workspaces remember their `origin`, so closing one needs no target.

The router was first framed as a React Router replacement, and the roadmap's
parity gaps (`useBlocker`, outlet context, redirects, `handle`) copy RR's
shapes. The 2026-12-16 API review found the router's strengths are exactly
what RR lacks and its weaknesses map onto RR features. So instead of matching
RR, this proposal answers the same needs the router's own way.

## What it fixes

From the 2026-12-16 API review (probe compiled against registered routes and
workspaces):

- **`navigate()` checks nothing.** `navigate("/setings")`, `navigate("/users/:id")`
  without params, and `{ params: { idd: "1" } }` all compile — every mistake
  falls through to the `(to: string)` overload (`router/hooks.ts`,
  `router/RouterContext.ts`). The typed overload only buys autocomplete.
- **`Link` is strict to a fault.** Under `Register` it rejects
  `<Link to="/users/42">` and `<Link to="/search?q=x">`, both documented. There
  is no query prop, and `href` is a plain anchor with a full page load — so a
  typed client-side link cannot carry a query string.
- **`RouteComponentProps<{ id: string }>` does not compile** (DEV.md known
  quirk), and while it fails the route map loses its key types, switching off
  route checking app-wide.
- **Three overlapping ways to stop a navigation, none complete:** `guard`
  (entry, per route), `usePrompt` (native `confirm()` only),
  `onBeforeNavigate` (global; on a workspace navigation `cancel()` blocks only
  the URL change). `useBlocker` would be a fourth.
- **`usePrompt` is a single slot.** It assigns `store.onPrompt`; two dirty
  components overwrite each other, and whichever cleans up first deletes
  the prompt for both — the other stays dirty, unprotected. The slot is synchronous (`(message) => boolean`), which is
  why a custom dialog cannot hold a navigation today.
- **Imperative `navigate()` is a silent no-op before `AppProvider` mounts**,
  so an early redirect (an Axios interceptor on boot) is lost.
- **`config.auth.isAuthenticated` is captured at first render**
  (`AppProvider.tsx`), so one that reads React state is stale forever.

## The four pieces

API names below are sketches. The shapes are the proposal; the names are
open question 7.

### 1. Everything that navigates is a link

Most `navigate()` calls are click handlers on things that are not anchors:
table rows, buttons, menu items, cards. Make them links instead.

```tsx
// Any element: real href, client-side click, active state, new-tab on
// modifier click. <Link> becomes <a {...useLink(...)}>.
const row = useLink("/walls/:id", { params: { id: wall.id }, search: { mode: "live" } });
return <tr {...row}>…</tr>;

// A Back control that is a real link: href is the previous entry (or the
// fallback on a deep link); click calls back() when there is history.
const backLink = useBackLink({ fallback: "/walls" });
```

**Per-route query schemas** type the `search` side, reusing the
`QueryParamDescriptor` shape `useQueryState` already has:

```tsx
defineRoutes({
  "/search": {
    component: Search,
    query: { q: { type: "string" }, page: { type: "number", default: 1 } },
  },
});

<Link to="/search" search={{ q: "router" }}>…</Link>   // checked against the schema
function Search({ query }: RouteProps<"/search">) {   // { q?: string; page: number }
```

- **No string overload.** Typed links and targets are the only way in. A
  query string in `to` is replaced by `search`.
- **Link values.** `link(to, { params, search, replace, state })` builds a
  typed, inert target value. Exits (piece 3), `otherwise` (piece 2) and the
  escape hatch (below) take link values, never strings.
- **The escape hatch is `go(link)`** — for a command palette or a target only
  known at runtime. It takes a link value, so it is typed, and it is the
  exception rather than the way to navigate. External URLs keep `href`.
- **Integration:** `Link` already does the work — modifier-click passthrough,
  user `onClick` first with `preventDefault()` as opt-out, `toExternal` for
  `href` while navigating with the internal path. `useLink` is that logic
  extracted. `useBackLink` reads `HistoryStack.peekBack()`.
- **Typing prerequisite:** route components typed from their own definition
  (`RouteProps<"/search">`, and the `exit` prop in piece 3) need `defineRoutes`
  to adopt the per-key constraint `defineWorkspaces` already uses
  (`const TMap extends { [K in keyof TMap]: … }`). DEV.md warns of variance
  fallout; spike this first (open question 1).

### 2. Redirects and access are route data, and they stay checked

```tsx
// Any store works: the contract is React's useSyncExternalStore shape, so
// there is no dependency and no adapter — zustand, a TanStack Query
// observer, a chbus-fed store or a plain object all fit.
const signedIn: Condition = {
  subscribe: (onChange) => session.subscribe(onChange),
  getSnapshot: () => (session.status === "unknown" ? "pending" : session.status === "active"),
};
const wallExists = ({ id }: { id: string }): Condition => ({ … });

defineRoutes({
  "/":          { redirect: link("/walls") },
  "/walls":     { component: WallsLayout, requires: [signedIn], otherwise: link("/login") },
  "/walls/:id": { component: Wall, requires: [wallExists], otherwise: "notFound" },
});
```

- **`redirect`** replaces `<Navigate>` (roadmap item 4, same shape): a link
  value or `(params) => link`, mutually exclusive with `component`, `replace`
  semantics, honoured on the initial match through `evaluateInitialRoute()`.
- **`requires` / `otherwise`** are checked like guards on every way in —
  `navigate`, popstate, the initial match — over the matched chain,
  outermost first (an ancestor's `requires` covers its children). Unlike
  guards they **stay checked while the route is on screen**: when a
  condition's snapshot changes, the router re-evaluates the current chain,
  and the first definite `false` applies that route's `otherwise` with
  `replace` (an automatic exit adds no history entry).
- **Parameterised conditions** (`wallExists`) are created per activation —
  when the route's params change — and unsubscribed when the route is left,
  so a render never resubscribes.
- **`"pending"` is a first-class answer.** On entry it renders the loading
  chain, exactly as an async guard does today (`initialGuard: "pending"`).
  While a route is on screen, pending keeps it there. Only a definite `false`
  moves anyone, so data that is refetching never bounces the user.
- **What it removes:** logout, session expiry and a deleted entity move the
  user with no `navigate()` anywhere. The Axios interceptor marks the session
  expired; the router reacts. Because the router reads the snapshot when it
  mounts, the before-mount race is gone for this case.
- **Redirect cycles** (an `otherwise` target whose own condition fails)
  keep the existing rule for guard cycles: stop and stay on the loading
  state, the safe failure mode, plus a development-time error naming the
  routes.
- **Guards stay** for one-shot async checks at entry (a server round trip).
  Whether they fold into conditions is open question 5.
- **Later, workspaces:** the `authenticated` and `time-limited` rules are
  conditions in disguise. Expressing workspace auth as conditions would make
  it live too, and would retire the captured-at-mount `isAuthenticated`.

### 3. Exits — the component says what happened, its host says where it leads

Exits are callback props whose implementations live in the route map.

```tsx
// The component declares the facts it can report.
type NewWallExits = { created: Wall; cancel: void };

function NewWall({ exit }: ExitProps<NewWallExits>) {
  const save = useSaveWall({ onSuccess: (wall) => exit("created", wall) });
  useDirty(form.isDirty);
  return <form>… <button type="button" onClick={() => exit("cancel")}>Cancel</button></form>;
}

// The route decides what those facts mean.
defineRoutes({
  "/walls/new": {
    component: NewWall,
    exits: {
      created: (wall) => link("/walls/:id", { params: { id: wall.id }, replace: true }),
      cancel: "origin",
    },
  },
});
```

- **No URLs in components is the point.** The component never names a
  destination, so it can't name a wrong one, and moving a route edits the
  map, not every component that leads there.
- **Reuse across hosts is a bonus.** A camera view rendered as a section of
  the camera route and as a live-feed workspace can map "show events"
  differently in each. Not a creation form, though: editing is part of the
  app, so it is a route (see [WORKSPACE_WINDOWS.md](WORKSPACE_WINDOWS.md)
  for what makes a workspace).
- **Typed both ways.** `defineRoutes`/`defineWorkspaces` check that a host
  maps every exit its component declares, and each exit function's parameter
  is the declared payload. A typo in an exit name is a compile error.
- **`"origin"`** extends what workspaces already do to routes: where the user
  came from (the previous `HistoryStack` entry, taken with `back()` so the
  forward stack stays coherent), else a declared fallback.
- **Testing** needs no router: render the component with a mock `exit` and
  assert which fact it reported.
- **Development log** of every exit (route, exit, payload, target) answers
  "where does this go?", the one thing you can no longer read off the
  component.
- **Workspace exits are pinned** with the rest of the workspace design in
  [WORKSPACE_WINDOWS.md](WORKSPACE_WINDOWS.md) (proposed: `close`, `become`,
  `show`).

### 4. Unsaved changes are a fact too

```tsx
function EditWall() {
  useDirty(form.isDirty, { save: form.submit });   // the fact, and how to keep the work
  …
}

defineRoutes({ "/walls/:id/edit": { component: EditWall, confirmLeave: UnsavedChanges } });
// or once for the app: <AppProvider config={{ confirmLeave: UnsavedChanges }}>

function UnsavedChanges({ to, proceed, stay, save }: ConfirmLeaveProps) { … }  // app-owned UI;
                                                                          // save only when a reporter offered one
```

- **Replaces** `usePrompt`, roadmap item 1 (`useBlocker`) and the cancelling
  half of `onBeforeNavigate` (which becomes observe-only, or goes).
- **Any number of reporters.** `useDirty` registers with a counted registry,
  not a slot; the route is dirty while any reporter on it is.
- **Only leaving asks.** A reporter belongs to the route it renders under
  (`RouteBoundary` can provide the key). A navigation asks only if it leaves
  a dirty reporter's route — the key drops out of the target's matched
  chain, or that route's own params change (wall A → wall B asks even though
  React keeps the instance). Moving between children of a dirty layout does
  not ask. That covers vms-frontend's blocker predicate
  (`!next.path.includes("videowalls")`) without a predicate, provided the
  edit state is reported from the walls layout, which is what that predicate
  suggests. Whether some app still needs a target predicate is open
  question 9.
- **A reporter can offer to save** (agreed 2026-12-17):
  `useDirty(isDirty, { save })`. With `save` provided the dialog gets a third
  action, so it can offer Save, Discard and Cancel — `save` runs, and the
  navigation proceeds only if it resolves. Planner's event editor wants
  exactly this.
- **Without a declared dialog** the fallback is the native `confirm()`, so
  nothing changes for apps that don't opt in. `beforeunload` stays native —
  browsers allow no custom UI there.
- **Integration:** the store's prompt check (in `navigate`, `back` and
  `handlePopState`) becomes asynchronous: the navigation is held pending
  while the dialog is open, then committed or dropped. On popstate the URL
  has already moved, so the entry is re-pushed while the dialog shows (P2
  already does this on refusal) and replayed on `proceed`. The P2
  exemptions carry over unchanged: workspace navigation and query-only
  changes never ask. Order stays confirm → guard/conditions → commit.

## What stays imperative

- **`go(link)`** — the typed escape hatch above.
- **Workspace actions** (`open`, `focus`, `close`, `updateParams`) — domain
  verbs, and `open()` is already focus-or-open.
- **`useQueryState` setters** — state updates, not navigation.

## Effect on the public API

| Today | Proposed |
|---|---|
| `useNavigation().navigate`, imperative `navigate()` | `useLink`, exits, conditions; `go(link)` as the escape hatch |
| `useNavigation().back` | `useBackLink`, `"origin"` exits |
| `<Link to="/x?q=1">` | `<Link to="/x" search={{ … }}>`, typed by the route's `query` |
| `usePrompt`, `onBeforeNavigate` → `cancel()` | `useDirty` + `confirmLeave` |
| `guard` | kept for async entry checks; `requires`/`otherwise` for live ones |
| `config.auth.isAuthenticated` | later: conditions |

Old APIs keep working, deprecated, while apps migrate; remove them before
1.0.

## Effect on the roadmap

- **Item 1, `useBlocker`** → superseded by piece 4.
- **Item 4, declarative redirects** → folded into piece 2, same shape.
- **Items 2 (outlet data) and 3 (route meta), and A (named slots), B (route
  modules), C (query priming)** → unchanged. They are route data and fit this
  direction as they stand.

## Phases

1. **Links:** `useLink`, `useBackLink`, link values, `go`, per-route `query`,
   `search` on `Link`, `redirect`. Starts with the typing spike (open
   question 1). Fixes the navigation typing problems on its own.
2. **Unsaved changes:** `useDirty` + `confirmLeave`. Needed for vms-frontend
   parity anyway (it replaces `useBlocker`).
3. **Exits** on routes. Workspace exits are pinned
   ([WORKSPACE_WINDOWS.md](WORKSPACE_WINDOWS.md)).
4. **Conditions:** routes, then workspace auth.

Phases 1 and 2 unblock adoption. Phases 3 and 4 are where the design is most
its own and benefit most from real use first.

## Migration and validation

Before building, classify every `useNavigate` call in vms-frontend (18 per
the 2026-08-03 inventory) and Planner:

| Kind | Becomes |
|---|---|
| Click on a row, button or menu item | `useLink` |
| After a mutation (created, deleted, saved) | an exit |
| Auth, permission or entity-existence redirect | a condition |
| Cancel / back | `useBackLink` or an `"origin"` exit |
| Anything else | `go(link)` |

The split validates the design: if most calls land in the last row, the
proposal is wrong about where navigation comes from. Expect the vms-frontend
migration to become a redesign of those call sites rather than a port — the
original 2–3 day estimate assumed a port.

## Open questions

1. **Route component typing.** Can `defineRoutes` adopt `defineWorkspaces`'
   per-key constraint without the variance fallout DEV.md records? Exits,
   `query` and typed component props all depend on it. Spike first.
2. **`useLink` on non-anchors.** Emulate new-tab on middle- and
   modifier-click (`auxclick` → `window.open`), add `role="link"`,
   `tabIndex=0` and Enter handling — or restrict to anchors plus an `as`
   prop.
3. **Exit defaults.** Push or replace by default? Does an exit from a
   component that reported dirty skip the confirmation (the component itself
   is leaving — after a save, `isDirty` may not have re-rendered to false
   yet)? Leaning yes.
4. **Conditions vs unsaved changes.** When a condition fails on a dirty route
   (session expired mid-edit), is the move forced or confirmed? Forced is
   honest — the route is no longer valid — but loses work; that argues for
   making session refresh silent rather than for confirming.
5. **Guards.** Keep `guard` alongside conditions, or express async entry
   checks as conditions that start `"pending"`?
6. **Workspace exit vocabulary.** Pinned 2026-12-17 — see
   [WORKSPACE_WINDOWS.md](WORKSPACE_WINDOWS.md).
7. **Names.** `useLink`, `useBackLink`, `link`, `go`, `query`, `search`,
   `requires`, `otherwise`, `exits`, `useDirty`, `confirmLeave`.
8. **Targets inside the route map.** An exit or `otherwise` in `defineRoutes`
   refers to keys of the map being defined, before `Register` exists. Type
   them against the map's own keys inside `defineRoutes`, or resolve them
   lazily?
9. **Is "only leaving asks" enough?** Check vms-frontend's
   `UnsafeChangesDialog`: if its dirty state can be reported from the route
   whose subtree it protects, no target predicate is needed. If not,
   `useDirty(isDirty, { allow: (to) => … })` is the fallback.
