import type React from "react";
import { matchPathPrefix } from "./matcher";
import { shallowEqual } from "../utils/shallowEqual";

// ─── Types ────────────────────────────────────────────────────────────────────

/**
 * What a `confirmLeave` component receives. Once answered, the functions do
 * nothing, so a dialog that also reports its own closing is harmless.
 */
export interface ConfirmLeaveProps {
  /** Where the user is heading: a path with its query, without the base path. */
  to: string;
  /** Don't leave. During a save this gives up on leaving, not on the save. */
  stay: () => void;
  /** Leave, giving up the unsaved work. */
  discard: () => void;
  /**
   * Save, then leave — or stay, if saving says it did not work. Undefined
   * unless everything unsaved on the page being left can be saved: offering
   * it otherwise would drop the rest without saying so.
   */
  save: (() => void) | undefined;
  /** True from `save()` until it is known whether it worked. */
  isSaving: boolean;
}

/**
 * Tries to save and says whether it did. `false` or a rejection keeps the
 * user on the page. The answer is mandatory because the easy mistake is
 * handing over a submit handler that returns early on an invalid form.
 */
export type SaveUnsaved = () => boolean | Promise<boolean>;

/** The route a component renders under. An index leaves when a child enters. */
export interface RouteScope {
  key: string;
  isIndex: boolean;
}

export interface UnsavedReport {
  /**
   * Whose work it is. A route scope with the path it was rendered for; null
   * outside any route, where navigating loses nothing; "any-route" for the
   * older `usePrompt`, which asks on every route change.
   */
  scope: (RouteScope & { path: string }) | null | "any-route";
  save?: SaveUnsaved | undefined;
  /** Text for the native fallback. */
  message?: string | undefined;
}

export interface LeaveQuestion {
  Dialog: React.ComponentType<ConfirmLeaveProps>;
  props: ConfirmLeaveProps;
  /** The RouterView that shows it. */
  host: object;
}

interface LeaveRequest {
  /** Pathname being left, and the one being entered. */
  from: string;
  to: string;
  /** What to call the destination: path and query. */
  url: string;
  /** The app's own code, or the browser's back and forward. */
  by: "app" | "browser";
  /** Called if the user agrees later. Not called when the answer is immediate. */
  leave: () => void;
  stay?: (() => void) | undefined;
}

const DEFAULT_MESSAGE = "You have unsaved changes. Leave this page?";

// ─── UnsavedChanges ───────────────────────────────────────────────────────────

/**
 * Knows what is unsaved, decides whether a navigation would lose it, and
 * holds the question while an app-owned dialog is open.
 */
export class UnsavedChanges {
  private reports = new Map<object, UnsavedReport>();
  private question: LeaveQuestion | null = null;
  private hosts: object[] = [];
  private listeners = new Set<() => void>();

  /** Wired by AppProvider from the route registry. */
  matchChain?: (path: string) => string[];
  /** Wired by AppProvider: the nearest `confirmLeave` for a route, or the app's. */
  dialogFor?: (routeKey: string | null) => React.ComponentType<ConfirmLeaveProps> | undefined;

  constructor(private readonly getPath: () => string) {}

  // ─── Reports ───────────────────────────────────────────────────────────────

  report(id: object, report: UnsavedReport): void {
    if (this.reports.size === 0) window.addEventListener("beforeunload", this.handleUnload);
    this.reports.set(id, report);
  }

  clear(id: object): void {
    if (!this.reports.delete(id)) return;
    if (this.reports.size === 0) window.removeEventListener("beforeunload", this.handleUnload);
  }

  private handleUnload = (e: BeforeUnloadEvent): void => {
    const path = this.getPath();
    if (![...this.reports.values()].some((r) => !hasBeenLeft(r, path, this.matchChain))) return;
    e.preventDefault();
    // Legacy channel — modern browsers show their own message regardless.
    e.returnValue = DEFAULT_MESSAGE;
  };

  /** The reports whose component would not survive going `from` → `to`. */
  private lostBy(from: string, to: string): Array<[object, UnsavedReport]> {
    if (from === to) return [];
    return [...this.reports].filter(([, report]) => {
      if (report.scope === null) return false;
      if (report.scope === "any-route") return true;
      return (
        !hasBeenLeft(report, from, this.matchChain) &&
        !survives(report.scope, from, to, this.matchChain)
      );
    });
  }

  /**
   * Whether the page may be left before it is known where to. Answered now
   * rather than on arrival: a form that has just been saved can read as dirty
   * again by then, if it renders in between.
   */
  mayLeaveAnywhere(): boolean {
    if (this.question?.props.isSaving) {
      this.setQuestion(null);
      return true;
    }
    const path = this.getPath();
    return ![...this.reports.values()].some(
      (report) => report.scope !== null && !hasBeenLeft(report, path, this.matchChain),
    );
  }

  // ─── The question ──────────────────────────────────────────────────────────

  /**
   * Whether a navigation may go ahead. "leave" and "stay" are immediate — no
   * callback follows; "held" means a dialog is open, and `leave` or `stay` is
   * called once it is answered.
   */
  ask({ from, to, url, by, leave, stay }: LeaveRequest): "leave" | "stay" | "held" {
    const lost = this.lostBy(from, to);
    if (lost.length === 0) return "leave";

    if (this.question?.props.isSaving) {
      // What the app does while saving is part of saving — a save handler
      // that also closes the page. The user pressing Back again is not.
      if (by === "browser") return "stay";
      this.setQuestion(null);
      return "leave";
    }

    const Dialog = this.dialogFor?.(this.innermostRoute(lost, from));
    const host = this.hosts[0];
    if (!Dialog || !host) {
      const message = lost.find(([, r]) => r.message !== undefined)?.[1].message;
      return window.confirm(message ?? DEFAULT_MESSAGE) ? "leave" : "stay";
    }

    // Replaces a question already open: the latest destination is the one
    // the user means. Its answers go dead with it.
    const isCurrent = () => this.question !== null && this.question.props.stay === props.stay;
    const answer = (then?: () => void) => {
      if (!isCurrent()) return;
      this.setQuestion(null);
      then?.();
    };
    const canSaveAll = lost.every(([, report]) => report.save !== undefined);
    const props: ConfirmLeaveProps = {
      to: url,
      stay: () => answer(stay),
      discard: () => answer(leave),
      save: canSaveAll
        ? () => {
            if (!isCurrent() || this.question!.props.isSaving) return;
            this.setQuestion({ Dialog, host, props: { ...props, isSaving: true } });
            this.saveAll(lost.map(([id]) => id), (saved) => answer(saved ? leave : stay));
          }
        : undefined,
      isSaving: false,
    };
    this.setQuestion({ Dialog, host, props });
    return "held";
  }

  /**
   * Runs every save and reports whether all of them worked. An error counts
   * as "no" and is then left to surface as the app's own, uncaught.
   */
  private saveAll(ids: object[], done: (saved: boolean) => void): void {
    let results: Array<boolean | Promise<boolean>>;
    try {
      // Looked up now rather than when the question was asked: the component
      // may have rendered since. One that is gone or clean has nothing to
      // save. No `?? true` on the answer: a handler that returns nothing did
      // not say it saved.
      results = ids.map((id) => {
        const report = this.reports.get(id);
        if (report === undefined) return true;
        return report.save === undefined ? false : report.save();
      });
    } catch (error) {
      done(false);
      throw error;
    }
    if (results.every((result) => typeof result === "boolean")) {
      done(results.every((result) => result === true));
      return;
    }
    void Promise.all(results).then(
      (settled) => done(settled.every((result) => result === true)),
      (error: unknown) => {
        done(false);
        throw error;
      },
    );
  }

  /** Forgets an open question without answering it: its page is gone. */
  drop(): void {
    if (this.question) this.setQuestion(null);
  }

  /** The deepest route losing work, whose `confirmLeave` is the closest one. */
  private innermostRoute(lost: Array<[object, UnsavedReport]>, from: string): string | null {
    const chain = this.matchChain?.(from) ?? [];
    let deepest = -1;
    for (const [, { scope }] of lost) {
      if (scope !== null && scope !== "any-route") {
        deepest = Math.max(deepest, chain.indexOf(scope.key));
      }
    }
    return chain[deepest] ?? null;
  }

  // ─── Showing it ────────────────────────────────────────────────────────────

  /** Registers a RouterView able to show the dialog. The first one does. */
  attachHost(host: object): () => void {
    this.hosts.push(host);
    return () => {
      this.hosts = this.hosts.filter((h) => h !== host);
      // Nobody left to answer it, and a navigation must not hang on it.
      if (this.question?.host === host) this.drop();
    };
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  getQuestion = (): LeaveQuestion | null => this.question;

  private setQuestion(question: LeaveQuestion | null): void {
    this.question = question;
    for (const listener of this.listeners) listener();
  }
}

// ─── Leaving ──────────────────────────────────────────────────────────────────

/**
 * Whether what renders in `scope` is still there after `from` → `to`. It is
 * not when its route drops out of the matched chain, when the route's own
 * params change (another wall is another draft, even if React keeps the
 * instance), or, for an index, when a child takes its place.
 */
function survives(
  scope: RouteScope,
  from: string,
  to: string,
  matchChain: UnsavedChanges["matchChain"],
): boolean {
  if (from === to) return true;
  const chain = matchChain?.(to) ?? [];
  const depth = chain.indexOf(scope.key);
  if (depth === -1) return false;
  if (scope.isIndex && depth !== chain.length - 1) return false;
  return shallowEqual(
    matchPathPrefix(scope.key, from).params,
    matchPathPrefix(scope.key, to).params,
  );
}

/**
 * Whether the router has already moved off the page a report belongs to. The
 * component can still be on screen, and still dirty, while the next route
 * loads; its question has been answered.
 */
function hasBeenLeft(
  report: UnsavedReport,
  current: string,
  matchChain: UnsavedChanges["matchChain"],
): boolean {
  const { scope } = report;
  if (scope === null || scope === "any-route") return false;
  return !survives(scope, scope.path, current, matchChain);
}
