# Workspaces as windows — pinned design notes

> **Status: pinned 2026-12-17.** Discussed 2026-12-16/17, then parked so
> declarative navigation ([DECLARATIVE_NAVIGATION.md](DECLARATIVE_NAVIGATION.md))
> ships first. Nothing here is agreed in detail or built. The decisions still
> open are listed at the end.

## What a workspace is

**A workspace is additional.** Close every workspace and the app must still
be whole. A route is a place in the app; a workspace is a utilitarian view the
user opens over it, for a task, and closes after — user-scoped, short-lived in
purpose, durable while open (a reload or a PWA restart doesn't close it; only
the user does). Roughly: a window, not a page.

Reach for a workspace when the user can have several at once, it should keep
running while they look elsewhere, they decide it exists, and opening it again
should return the same one (params are identity). In a video-management app:
a live camera feed, a video wall, a user-built scratch wall, an incident
investigation. Not workspaces: settings, lists, dashboards, modals, detail
pages — and not creation or edit forms, because editing is part of the app.

Planner's first draft used workspaces as section targets (Calendar,
Dashboard, Edit). Those are persistent views over the main app — routes. The
README should carry the "additional" test in a short "Route or workspace?"
section so the next app doesn't take the same detour.

## Workspace state: two kinds

- **Edits to database data ask before the window closes.** The component
  reports `useDirty(isDirty, { save })`; with `save` provided, the dialog
  offers Save, Discard and Cancel. Switching between windows never asks.
- **Everything else persists automatically, per identity.** Something like
  `useWorkspaceState(key, initial)`: `useState` semantics, saved to
  localStorage under template + params — not the window id, which is new on
  every open. Reopen with the same params and it comes back as you left it;
  different params is a fresh canvas.

This is new: today persistence stores *which* windows are open, keyed by id,
not what's inside them. To decide: a cap on stored identities with
least-recently-used eviction; versioning through `config.persist.version`;
a user key from config so shared machines don't mix users, cleared on
sign-out; sync between app windows through storage events. The line between
the two kinds is the developer's — docs must say database data never goes in
workspace state.

## Workspace exits (proposal open question 6)

Proposed, not agreed. If workspaces are additional, their exits change the
set of open windows and never move the app itself:

- **`close`** — done with it; back to its origin. Most exits.
- **`become`** — this window turns into another in the same slot (a clip
  opens as an investigation; a feed switches camera). A same-template
  `become` is what `updateParams` does today, honestly named.
- **`show`** — point the background route somewhere and bring it forward,
  leaving the window open.

Not allowed: "navigate away from the workspace".

## Desktop PWA: a windows adapter

An installed desktop app fits the "additional" model: the main window is the
app; each workspace can be its own window, on any monitor. One adapter would
open browser tabs in a browser and app windows in an installed app (the
protocol below is identical). Jobs it could take on:

1. **Focus-or-open across windows** — today `window.open(url, "_blank")`
   can't bring an existing window forward; a window named after the
   workspace's identity could be.
2. **Launch handling** — manifest `launch_handler: { client_mode:
   "focus-existing" }` hands a launched URL to the running window through
   `launchQueue`; the router turns it into navigation or focus-or-open.
3. **Screen placement** — the Window Management API lists screens; a wall
   opens on a chosen monitor, remembered with its saved state.
4. **Restore after restart** — browsers need a user click per
   `window.open`, so offer the list of windows that were open, one click each.
5. **Tabbed display mode** maps exactly (pinned home tab = the app) but is
   stable only on ChromeOS; behind a flag elsewhere. Watch, don't build on it.

Items 2, 3 and 5 are Chromium-only. Safari on macOS adds sites to the Dock
without these APIs; Firefox desktop support is unclear. Verify first that an
in-scope `window.open` from an installed Chromium app opens an app window.

## The main window is the control panel

The main window must know every open workspace so the user can change them
from the panel that stays in the app. Today's tabs adapter
(`adapters/BrowserTabAdapter.ts`) does not support that:

- A window the user closes (OS button, Cmd+W) stays listed forever — nothing
  in the router listens for a window going away.
- `updateParams`/`updateTitle` change only the main window's copy; the
  workspace window never hears, and vice versa.
- `focus(id)` only emits a local event.
- A reloaded main window restores its list from localStorage without knowing
  which windows are alive.
- Messages to a window that is still loading are lost.

These are bugs for browser tabs too.

**Proposed model: each window owns itself; the main window mirrors and
commands.**

1. **Presence through Web Locks** — each workspace window holds a lock named
   after its id; the browser releases it when the window closes or crashes,
   so the main window learns without relying on unload events.
2. **Roll call on start** — the main window asks "who's there?" and every
   live window answers with its params and title, rebuilding the panel after
   a reload or after the main window was closed and reopened.
3. **Commands out, reports back** — `become`, title, close and `show` travel
   as typed messages; the window applies them, updates its own URL and
   reports its state. The panel shows what windows report.
4. **Hold until ready** — commands and app channel messages for a window
   that is still loading wait until it announces itself.

Two control panels (the app open twice) work for free: both mirror the same
windows.

Connections: **close is a request** the window can decline (unsaved database
edits are confirmed in that window); the **identity-keyed state is shared
storage**, so the panel can edit a window's saved state and the window
updates live; **"in view" comes from each window's visibility**, so a
minimized window gets `view_exited` and can pause its video.

Limits: bringing another window forward is best-effort (needs the reference
`window.open` returned, lost on reload, and browsers may refuse); the OS
close button on a window with unsaved database edits gets only the browser's
native prompt. Web Locks, BroadcastChannel and storage events work in all
current browsers.

## Open decisions

1. When the main window closes, do workspace windows keep running (walls on
   other monitors) or close with it? The model above assumes they keep running.
2. Which browsers will desktop users run? Decides how much of the windows
   adapter is worth building beyond plain `window.open`.
3. Workspace exit vocabulary (above).
4. Workspace-state housekeeping: cap, eviction, user key, versioning.
