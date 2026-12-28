# Declarative navigation — design proposal

> **Status: phases 1 (2026-12-27) and 2 (2026-12-28) shipped, 3–4 proposed.**
> Links, redirects, typed queries and unsaved changes are documented in
> README.md, their invariants in DEV.md. What follows is still to build. Per house rules the design is agreed
> before code: resolve a phase's open questions, then build it, move its
> invariants into DEV.md and delete it here.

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

From the 2026-12-16 API review. The typing problems it found went with phase
1, the overlapping and single-slot ways to stop a navigation with phase 2;
these remain:

- **`go()` is a no-op before `AppProvider` mounts** (reported in development
  since phase 1), so an early redirect (an Axios interceptor on boot) is
  still lost.
- **`config.auth.isAuthenticated` is captured at first render**
  (`AppProvider.tsx`), so one that reads React state is stale forever.

## The remaining pieces

API names below are sketches. The shapes are the proposal; the names are
open question 7. Targets in the map are the same plain values `redirect`
takes: a route key, or `{ to, params, search, … }`, checked against the map's
own keys.

### 1. Access is route data, and it stays checked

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
  "/walls":     { component: WallsLayout, requires: [signedIn], otherwise: "/login" },
  "/walls/:id": { component: Wall, requires: [wallExists], otherwise: "notFound" },
});
```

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

### 2. Exits — the component says what happened, its host says where it leads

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
      created: (wall) => ({ to: "/walls/:id", params: { id: wall.id }, replace: true }),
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

## What stays imperative

- **`go(link)`** — for when nothing is clicked.
- **Workspace actions** (`open`, `focus`, `close`, `updateParams`) — domain
  verbs, and `open()` is already focus-or-open.
- **`useQueryState` setters** — state updates, not navigation.

## Effect on the public API

| Today | Proposed |
|---|---|
| `go(link(…))` after a mutation or an auth change | exits, conditions |
| `useNavigation().back` | `"origin"` exits (`useBackLink` for what is clicked) |
| `guard` | kept for async entry checks; `requires`/`otherwise` for live ones |
| `config.auth.isAuthenticated` | later: conditions |

Old APIs keep working, deprecated, while apps migrate; remove them before
1.0.

## Effect on the roadmap

- **Items 2 (outlet data) and 3 (route meta), and A (named slots), B (route
  modules), C (query priming)** → unchanged. They are route data and fit this
  direction as they stand.

## Phases

1. ~~**Links**~~ — shipped.
2. ~~**Unsaved changes**~~ — shipped.
3. **Exits** on routes. Workspace exits are pinned
   ([WORKSPACE_WINDOWS.md](WORKSPACE_WINDOWS.md)).
4. **Conditions:** routes, then workspace auth.

Phases 3 and 4 are where the design is most its own and benefit most from
real use first.

## Migration and validation

Classify every `useNavigate` call in vms-frontend (18 per
the 2026-08-03 inventory; not done yet) and Planner (below):

| Kind | Becomes |
|---|---|
| Click on a row, button or menu item | `useLink` |
| After a mutation (created, deleted, saved) | an exit |
| Auth, permission or entity-existence redirect | a condition |
| Cancel / back | `useBackLink` or an `"origin"` exit |
| Anything else | `go(link)` |

Planner has 21 `navigate` calls (read 2026-12-28). Eight are clicks: opening
and creating things in the library, a day's arrow, the edit buttons on an
event's sheet. Three are the editors' shared "close", which stands for two
facts: Cancel, a Back link, and saved, an exit. Ten stay `go(link(…))`:
swiping between days, weeks and months, tapping an empty spot on a grid (the
time comes from where the tap landed), search hits, the header's view menu.
That is close to half, but it is a gesture-driven calendar, and those ten are
the "nothing to turn into a link" case rather than a sign of a missing piece.

The split validates the design: if most calls land in the last row, the
proposal is wrong about where navigation comes from. Expect the vms-frontend
migration to become a redesign of those call sites rather than a port — the
original 2–3 day estimate assumed a port.

## Open questions

Numbers are kept stable; 1, 2 and 8 were settled by phase 1, 9 by phase 2.

3. **Exit defaults.** Push or replace by default? Does an exit from a
   component that reported dirty skip the confirmation? For a `created` or
   `saved` exit it should, but for `cancel` it should not, so the exit alone
   does not say. Phase 2 answers it for navigation with the function
   `useDirty` returns ("this is saved now"); leaning towards exits needing
   nothing more.
4. **Conditions vs unsaved changes.** When a condition fails on a dirty route
   (session expired mid-edit), is the move forced or confirmed? Forced is
   honest — the route is no longer valid — but loses work; that argues for
   making session refresh silent rather than for confirming.
5. **Guards.** Keep `guard` alongside conditions, or express async entry
   checks as conditions that start `"pending"`?
6. **Workspace exit vocabulary.** Pinned 2026-12-17 — see
   [WORKSPACE_WINDOWS.md](WORKSPACE_WINDOWS.md).
7. **Names.** Still open: `requires`, `otherwise`, `exits`.
10. **Typing an exit's payload.** Infer an exit function's parameter from the
    component's declared `ExitProps`. Phase 1 showed the direction that works
    (component to map, see DEV.md on `SchemaFor`); the reverse silently
    collapses the map.
