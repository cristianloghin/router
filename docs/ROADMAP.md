# ROADMAP.md — parity gaps and proposed features

Working list of library changes, to be picked up incrementally. Items graduate
out of this file when implemented (document the result in DEV.md / README.md
and delete the entry — same lifecycle as the original spec docs).

> Provenance: the parity gaps and proposed features below come from assessing
> the library as a React Router v7 replacement for **vms-frontend**
> (2026-08-03), a 47-file RR surface with a four-level nested route tree. The migration was judged
> feasible (~2–3 days) with the gaps below as the only real friction. The
> adoption goal is workspaces: user-created "scratch" walls and other views
> the app doesn't natively support, as tabbed workspaces.

> Also shipped: the **nesting-at-depth verification** (item 5). It found two
> real defects rather than confirming the model — a parametric route's `index`
> never rendered, and an ancestor layout received empty params whenever a
> deeper child matched. Both fixed; the four-level tree now lives in
> `__tests__/deep-nesting.test.tsx` and in the playground under
> `/videowalls`.

> Shipped and graduated out — the **Planner correctness gaps** (assessed
> 2026-09-01), kept here as a key because entries below and the git history
> still refer to them by label:
> **P1** guards on the initial match and on popstate · **P2** `usePrompt`
> honoured on browser back/forward · **P3** the history cursor tracking
> browser back/forward · **P4** `useQueryState` typing an absent param as
> optional, plus thunk defaults. Behaviour and invariants are in DEV.md and
> README.md.

> **Direction change (2026-12-16):** the router stops chasing React Router
> parity and answers the same needs its own way — components report facts,
> the route map decides where they lead. See
> [DECLARATIVE_NAVIGATION.md](DECLARATIVE_NAVIGATION.md) (proposed, not yet
> agreed in detail). It supersedes item 1 and folds in item 4; the other
> items fit it as they stand.

Usage inventory that drove this list (vms-frontend, RR v7):
`useNavigate` ×18, `useParams` ×13, `useOutletContext` ×7, `useLocation` ×5,
`Outlet` ×5, `Link` ×5, `useSearchParams` ×2, `useMatches`+`handle` ×1,
`useBlocker` ×1, `<Navigate>` redirect elements ×2.

---

## Parity gaps (adoption blockers first)

### 0. Widen the `@mikrostack/chbus` peer range

Not an RR parity gap, but it blocks adoption in any app that already uses
chbus. The peer range is `^0.4.0`, which for 0.x means 0.4.x only; chbus is
at 0.6.1 (buffered channels landed in 0.6.0). An app on chbus 0.5 or later
gets an npm ERESOLVE on install. Run the suite against 0.6, widen the range
(e.g. `>=0.4.0 <0.7.0`), and fix README's stale "Requires `^0.3.1`". The
app should then pass its own bus to `AppProvider`, so workspace traffic and
app traffic share one bus and one logger.

### 1. `useBlocker` — blocker state machine for custom dialogs

> **Superseded (2026-12-16)** by `useDirty` + `confirmLeave`, piece 4 of
> [DECLARATIVE_NAVIGATION.md](DECLARATIVE_NAVIGATION.md). The need below is
> unchanged and still blocks adoption; the predicate in the sketch is
> covered there by "only leaving asks" (open question 9). Kept for the
> requirements: both consumers, P2's popstate handling and its exemptions.

The one hard blocker. `usePrompt` is native-`confirm()` only. vms-frontend's
`UnsafeChangesDialog` (unsaved wall edits) needs RR's resumable model: block
the navigation, render app-owned dialog UI, then let the user resolve it.
`onBeforeNavigate` + `cancel()` cannot express "hold this navigation pending
an async decision", and it is app-global config, not component-local.

Proposed shape:

```tsx
const blocker = useBlocker(({ next }) => isDirty && !next.path.includes("videowalls"))
// blocker.state: "idle" | "blocked"
// blocker.next: target location while blocked
// blocker.proceed(): resume the held navigation
// blocker.reset(): discard it, stay put
```

Design notes: one active blocker per mount is fine (RR allows one globally);
must interact sanely with guards (guards run after a blocker proceeds, not
before it blocks) and with workspace navigation (swipe/scroll sync already
bypasses prompts — blockers should follow the same rule).

Second consumer: Planner's `EventEditor` holds an unsaved draft and already
ships its own `ConfirmDialog` — a native `confirm()` inside an installed PWA
reads as a defect. `usePrompt` now covers the browser's own back button
(P2, shipped); `useBlocker` must inherit that popstate handling rather than
re-open the hole — including the re-push-on-refusal and the two exemptions
(workspace exit, query-only changes) documented in DEV.md.

### 2. Parent→child data through the outlet

`outlet` is a rendered element with no data channel; RR's `useOutletContext`
has 7 call sites in vms-frontend (e.g. an events shell passing a `vehicleMap`
to whichever child page renders). Explicit React context works and is the
philosophically cleaner answer — the gap is boilerplate, not capability.

Two candidate shapes (pick one):

- Render-prop outlet: route components may call `outlet(ctx)` when `outlet`
  is a function — zero new API surface, typed via `RouteComponentProps`.
- `createRouteContext<T>()` helper returning a `{ Provider, useRouteContext }
  ` pair, so the pattern is one import instead of hand-rolled context.

### 3. Per-route metadata (`meta` + `useRouteMeta`)

RR's `handle` + `useMatches` carries route-level metadata (vms-frontend: the
wall mode `live | recording | export | edit` rides on route config, read from
the matched chain). App-wide `useMeta` already exists; extend the concept to
routes:

```tsx
defineRoutes({
  "/videowalls/:id/live": { component: LiveWall, meta: { mode: "live" } },
})

const { mode } = useRouteMeta<{ mode?: WallMode }>() // merged along the matched chain, nearest wins
```

### 4. Declarative redirects

> **Folded into** piece 2 of
> [DECLARATIVE_NAVIGATION.md](DECLARATIVE_NAVIGATION.md) (2026-12-16), same
> shape — `redirect` takes a link value there rather than a string.

No equivalent of `{ path: "/", element: <Navigate replace to="/videowalls" /> }`.
Workarounds (guard returning a string, navigate-in-effect component) are
noise for a common need. Proposed:

```tsx
defineRoutes({
  "/":           { redirect: "/videowalls" },          // replace by default
  "/monitoring/:id": { component: X, index: ... },     // unchanged
})
```

~10 lines in the registry/matcher; `redirect` and `component` mutually
exclusive.

Second consumer: Planner needs `/` → `/day`, because the PWA's `start_url` is
the bare base and every cold launch lands there. P1 has shipped, so the
initial match is now an evaluated step (`evaluateInitialRoute()`) rather than
a hole — a `redirect` entry has to be honoured there too, alongside the guard.

### Explicitly rejected (decisions, kept so they aren't relitigated)

- **Relative navigation** (`navigate("events/alerts")`): stays unsupported.
  Absolute paths are a feature; vms-frontend has exactly one relative call to
  fix on their side.
- **RR-style loaders / data APIs**: rejected. Adopting apps keep data in
  domain-layer TanStack Query hooks (DRSp); loaders would compete with that.
  See "query priming" below for the non-competing alternative.

---

## Proposed features (DRSp-aligned, post-parity)

Context: adopting apps follow the Domain-Route-Service pattern — routes are
orchestrators, layouts are dumb slot components (`@mikrostack/rst`), domains
own data. Features below make the router a better citizen of that shape.

### A. Named slots — parallel route outlets (the headline feature)

Routes currently feed exactly one slot: the outlet. DRSp layouts are
slot-based, and real apps have per-route toolbars/sidebars/headers.
vms-frontend's walls section contorts around this today: "actions" toolbars
are registered as *index children* at every tree level to get a per-depth
toolbar out of a single-outlet model.

```tsx
defineRoutes({
  "/videowalls":     { component: WallsShell,   slots: { actions: WallActions, sidebar: WallSidebar } },
  "/videowalls/:id": { component: SelectedWall, slots: { actions: SelectedWallActions } }, // overrides parent's
})

// In a layout:
<PageLayout>
  <PageLayout.Actions><RouterSlot name="actions" /></PageLayout.Actions>
  <PageLayout.Body>{outlet}</PageLayout.Body>
</PageLayout>
```

Resolution: nearest match wins along the matched chain, falling back toward
the root; absent slot renders null. Composes with rst (`RouterSlot` is a slot
whose content the route tree decides). No mainstream router does this well —
a genuine differentiator.

### B. Scoped route modules (sub-routing / federation)

The central route map is a choke point: every feature migration edits it, and
a bounded context's routes live far from its code. Let fragments compose:

```tsx
// route/walls/routes.ts — owned by the walls context
export const wallRoutes = defineRouteModule({
  "/":    { component: WallsShell },
  "/:id": { component: SelectedWall },
})

// config/routes.tsx — mounts contexts
const routes = defineRoutes({
  "/videowalls": mount(wallRoutes),
  "/events":     mount(eventRoutes),
})
```

Param types compose through `Register`. A lazy variant
(`mount(() => import("route/walls/routes"))`) gives per-section
code-splitting. Mirrors DRSp's bounded contexts: the route tree becomes as
federated as the domains already are.

### C. Query priming on navigation

The router knows a navigation is starting before React renders the target.
Let the route warm the query cache during the transition — fire-and-forget,
never blocking, no data ownership:

```tsx
"/fleetmanager/:id": {
  component: VehicleDetailRoute,
  prime: ({ params }) => queryClient.prefetchQuery(vehicleByIdOptions(params.id)),
}
```

This is the loader *benefit* (data starts loading at navigation time) without
the loader *architecture* (router owning data). Pairs with the existing
`isTransitioning`.

### D. View Transitions (garnish)

Route commits already run inside `startTransition` over mirrored state; wrap
them in `document.startViewTransition` where supported, opt-in (config flag
and/or per-`navigate` option). Cheap, degrades silently, makes the router
feel finished.

---

## Security hardening (audit 2026-08-11)

> Provenance: full-surface security review (routing core, matcher, Link,
> workspace auth, cross-tab messaging, persistence, CI) prompted by
> production adoption. Verdict: no externally exploitable vulnerability; the
> items below are hardening. Prod deps audit clean; the 11 npm-audit findings
> are all dev-toolchain (vite/vitest/ws) — `npm audit fix` when convenient.

Framing that governs this whole section: workspace auth is **client-side
gating, not security**. `time-limited` runs on the client clock,
`credential`/`custom` are app-supplied functions, and `auth.granted` is
flippable from devtools. Real resources (streams, APIs) must be authorized
server-side per request. This now says so in README's auth section (S3).

### S7. Release pipeline — must land before production

> Re-rated 2026-12-13 from optional hygiene to a **production blocker**.

Why it matters now: the point of replacing React Router with a hand-rolled,
near-zero-dependency router is to take popular, heavily targeted packages out
of the app's supply chain. The runtime side already does that — no
`dependencies`; the peers are React and `@mikrostack/chbus`, which itself has
none. But the trust doesn't disappear, it moves to *this repo's release
pipeline*, and that is where npm packages get compromised in practice: stolen
maintainer credentials and malicious code in build tooling. Today
`publish.yml` runs `npm ci` over 372 dev packages (vite, vitest, esbuild,
tsup — exactly the popular targets) in the same job that can publish
`@mikrostack/router`. A compromised dev package could publish a poisoned
release, or inject code into `dist` through the bundler, and the app would
trust it because it's ours.

Gaps in `.github/workflows/publish.yml` as of 0.9.1:

- `permissions` (`id-token: write`, `contents: write`) are declared at the
  workflow level, so the `test` job gets them too — and it runs on
  `pull_request` from same-repo branches (only fork PRs are downgraded to
  read-only).
- The publish job runs `npm ci`, including every dev package's install
  script, while holding `id-token: write` — i.e. with publish rights.
- `npm install -g npm@latest` fetches whatever is newest, inside the
  publish job.
- Actions are referenced by movable tags (`actions/checkout@v4`,
  `actions/setup-node@v4`, `softprops/action-gh-release@v2`). Tags can be
  repointed; the 2025 tj-actions/changed-files compromise worked that way.

**In the repo:**

- [ ] Move `permissions` to job level. Top level `contents: read` only; each
      job adds just what it needs.
- [ ] Split the publish job so no third-party package code runs where
      publishing is possible:
  - `build` (needs `test`; `contents: read`, no `id-token`):
    `npm ci --ignore-scripts`, version check, `npm run build`, `npm pack`,
    upload the tarball as an artifact. The artifact doubles as a record of
    exactly what was published.
  - `publish` (needs `build`; `id-token: write`; `environment: release`):
    setup-node, pinned npm, download the artifact, `npm publish <tarball>`.
    No checkout, no `npm ci`. Confirm the provenance attestation still
    attaches when publishing a tarball.
  - `release` (needs `publish`; `contents: write`, no `id-token`): push the
    `vX.Y.Z` tag and create the GitHub release.
- [ ] Pin every action to a full commit SHA with the version as a comment
      (`uses: actions/checkout@<sha> # v4.x.y`). Add
      `.github/dependabot.yml` for the `github-actions` ecosystem so the
      pins get bump PRs instead of rotting.
- [ ] Replace `npm install -g npm@latest` with an exact version. Don't just
      drop the step: publishing through OIDC (trusted publishing) needs npm
      ≥ 11.5.1, and the npm bundled with Node 24 may be older.
- [ ] Add `.npmrc` with `ignore-scripts=true`. Only esbuild (three copies)
      and fsevents have install scripts. Verified 2026-12-13: after
      `npm ci --ignore-scripts`, typecheck, the full test suite and
      `npm run build` all pass. Still to check: `npm run playground`. If
      esbuild ever needs its script, allow just that one
      (`npm rebuild esbuild`).
- [ ] Optional: print `npm pack --dry-run` in CI so an unexpected file or a
      sudden jump in `dist` size shows up in review.

**On GitHub / npmjs.com (manual, account settings):**

- [ ] GitHub → Settings → Environments: create `release`, deployment
      branches limited to `main`, optionally yourself as required reviewer —
      every publish then waits for one approval tap.
- [ ] npmjs.com → `@mikrostack/router` → Settings → Trusted publisher: set
      the environment name to `release`, so only the gated job can publish.
      Today any job in `publish.yml` that holds `id-token` could.
- [ ] npmjs.com → Publishing access: "Require two-factor authentication and
      disallow tokens". Trusted publishing keeps working; a token stolen
      from a dev machine (the Shai-Hulud worm pattern) can't publish.
- [ ] Revoke any old automation or granular access tokens on the account.

**Same for `@mikrostack/chbus`** (its own repo — it ships to the app next
to the router, so it is part of the same chain). Its `publish.yml` has the
same gaps (workflow-level permissions, `npm@latest`, tag-referenced actions,
`npm ci` + tests + publish in one job), and it publishes on any pushed
`v*.*.*` tag *from any branch*. Apply the steps above, plus verify the
tagged commit is on `main` before publishing
(`git merge-base --is-ancestor "$GITHUB_SHA" origin/main`; the checkout
already fetches full history).

**In the consuming apps** (vms-frontend, Planner):

- [ ] `ignore-scripts=true` in the app's `.npmrc`.
- [ ] A waiting period before installing brand-new versions, if the package
      manager supports one (e.g. pnpm's `minimumReleaseAge`) — most
      malicious releases are caught and pulled within days.
- [ ] `npm audit signatures` in the app's CI: checks registry signatures and
      provenance attestations of installed packages; `@mikrostack/*` should
      show verified attestations from these workflows.

---

## Production readiness (assessed 2026-12-13)

> Provenance: "is it solid enough for a professional app?" review. Verdict:
> the code is (832 tests, ~2.2 lines of test per line of source, 99–100%
> line coverage per file, strict typecheck clean, zero runtime deps,
> 13.5 KB min+gzip), but it is unproven in production. Besides the parity
> gaps and S7 above, two gaps stand between it and a first production
> release. Suggested rollout once they close: Planner first, let it run a
> few weeks, then vms-frontend.

### R1. Test React 19 in CI

The peer range claims `react >=18.0.0`, but CI only runs React 18.3. A run
against React 19.3.1 (2026-12-13) passed 828 of 829 tests; the one failure
was a real bug — `notFound()` on a route's first load rendered a blank page
instead of the fallback — fixed the same day (see DEV.md, "`notFound()` is
scoped to the path it was raised on"). The suite and `tsc --noEmit` against
`@types/react` 19 were both clean after the fix.

- [ ] Upgrade `@testing-library/react` 15 → 16 (15 is React-18-only; 16
      supports 18 and 19 and takes `@testing-library/dom` as a peer — add it
      as a devDependency).
- [ ] Add a `react: ["18", "19"]` matrix to the `test` job. After `npm ci`:
      `npm install --no-save react@$V react-dom@$V @types/react@$V
      @types/react-dom@$V`, then typecheck and test. This is the recipe the
      2026-12-13 run used; it needed nothing else.
- [ ] Until this lands, the first-load test in `RouterView.test.tsx` cannot
      catch its own regression — the bug only reproduces on React 19.

### R2. Real-browser tests for the workspace containers

jsdom has no layout, scrolling or scroll-snap, so the touch- and
scroll-driven parts are only tested against mocks: swipe settle and the
scroll→URL `replace` sync, `focus({ preventScroll })` inside the swipe
deck, scroll restoration, and the tabs adapter's `window.open` +
BroadcastChannel traffic. Branch coverage is lowest exactly there
(StackContainer 71%, TabsContainer 80%, SwipeContainer 84%).

- [ ] Add a small Playwright suite that drives the playground
      (`npm run playground`, port 5199, started via Playwright's
      `webServer`). The playground picks its adapter from
      `localStorage["playground:adapter"]` at load, so each test can seed it
      before navigating. Chromium is enough; mobile emulation for swipe.
- [ ] Smoke flows, one test each:
  - Swipe (touch emulation): swipe between workspaces → settles on a page,
    the URL is *replaced* (history length unchanged), `current` follows,
    and the lifecycle log shows `view_exited` before `view_entered`;
    settling on the root page reports `current: null`.
  - Tabs: `open()` spawns a tab at the workspace URL; a root→workspace
    channel message arrives in that tab and the reply comes back; the
    launching tab's URL never changes.
  - Back/forward: browser back and forward across routes and a workspace
    open/close; a `usePrompt` refusal on back keeps the page and re-pushes
    the entry; a guard runs on popstate.
  - Stack: open → focus → close returns to the origin route.
- [ ] Run it in CI after the unit tests, read-only permissions, with
      `--trace off` (turn traces on only to debug a failure).

---

## Suggested order

0. chbus peer range (0) — small; do it before the first chbus-using app
   installs the router.
1. Declarative navigation — settle its open questions first (the route
   typing spike leads), and classify vms-frontend's and Planner's
   `useNavigate` calls to validate it. Then phase 1 (links, `query`,
   `redirect` — absorbs item 4) and phase 2 (`useDirty` + `confirmLeave` —
   replaces item 1, and is what unblocks vms-frontend).
2. Named slots (A) — dissolves the walls section's worst contortion *during*
   its migration rather than porting the contortion.
3. Route meta (3) — small; route data, like the rest of the direction.
4. Outlet context (2) — small; decide the shape first.
5. Declarative navigation phases 3 (exits) and 4 (conditions) — the most
   novel parts; better after real use of phases 1–2.
6. Scoped modules (B), priming (C), view transitions (D) — pay off as more
   sections adopt; none block anything.

Security items are order-independent of the above. S1–S6 have shipped; only
S7 (release pipeline) is left, and it must land before any production
release — see its re-rating note. R1 (React 19 in CI) and R2 (browser tests)
belong in the same pre-production batch; R1 is small and should go first,
since the peer range already promises React 19.
