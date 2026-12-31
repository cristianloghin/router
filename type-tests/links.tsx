/**
 * Compile-time tests for the API as an app with registered routes sees it.
 * Never run — `npm run typecheck` is the test. They live outside src/ because
 * registering a map is global to a compilation, and src/ is tested without one.
 *
 * Every `@ts-expect-error` is a mistake that must not compile.
 */
import React from "react";
import {
  AppProvider,
  Link,
  defineQuery,
  defineRoutes,
  go,
  link,
  useBackLink,
  useDirty,
  useLink,
  useParams,
  type ConfirmLeaveProps,
  type RouteComponentProps,
  type RouteMap,
  type RouteProps,
} from "@mikrostack/router";

// ─── The map ──────────────────────────────────────────────────────────────────

const searchQuery = defineQuery({
  q: { type: "string" },
  page: { type: "number", default: 1 },
  tags: { type: "string[]", default: ["all"] },
});

const Page = () => null;
const User = ({ params }: RouteProps<"/users/:id">) => <p>{params.id}</p>;
const UserByParams = ({ params }: RouteComponentProps<{ id: string }>) => <p>{params.id}</p>;
const Slug = ({ params }: RouteComponentProps<{ slug: string }>) => <p>{params.slug}</p>;
const Search = ({ query }: RouteProps<"/search", typeof searchQuery>) => (
  <p>{query.q?.trim()} {query.page.toFixed()} {query.tags.join()}</p>
);
const Files = ({ params }: RouteProps<"/files/*">) => <p>{params["*"]}</p>;
const LazyUser = React.lazy(async () => ({ default: User }));

const routes = defineRoutes({
  "/": { redirect: "/users" },
  "/users": { component: Page, index: React.lazy(async () => ({ default: Page })) },
  "/users/:id": { component: User, guard: (params) => params.id !== "0" },
  "/users/:id/edit": { component: UserByParams },
  "/lazy/:id": { component: LazyUser },
  "/inline/:id": { component: ({ params, outlet }) => <p>{params.id}{outlet}</p> },
  // Inline, a component that reads the query says which one it is.
  "/inline-search": {
    component: ({ query }: RouteProps<"/inline-search", typeof searchQuery>) => <p>{query.q}</p>,
    query: searchQuery,
  },
  "/search": { component: Search, query: searchQuery },
  "/files/*": { component: Files },
  "/people/:id": { redirect: ({ id }) => ({ to: "/users/:id", params: { id } }) },
  "/find": { redirect: { to: "/search", search: { q: "x" } } },
});

declare module "@mikrostack/router" {
  interface Register {
    routes: typeof routes;
  }
}

/**
 * Inference must keep every key, inline components included. When a
 * definition's type depends on the map too early, TypeScript silently infers
 * `{}` — after which nothing links to anything, and every "rejected" case
 * below passes for the wrong reason.
 */
type Equal<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
export const keysSurvive: Equal<
  keyof typeof routes,
  | "/" | "/users" | "/users/:id" | "/users/:id/edit" | "/lazy/:id" | "/inline/:id"
  | "/inline-search" | "/search" | "/files/*" | "/people/:id" | "/find"
> = true;

export const app = <AppProvider routes={routes}>{null}</AppProvider>;

// ─── defineRoutes ─────────────────────────────────────────────────────────────

// Every way of writing a component is accepted…
class UserClass extends React.Component<RouteProps<"/users/:id">> {}
class SlugClass extends React.Component<RouteComponentProps<{ slug: string }>> {}
class SearchClass extends React.Component<RouteProps<"/search", typeof searchQuery>> {}
declare const wrapped: React.ComponentType<RouteComponentProps<{ id: string }>>;
declare const wrappedSearch: React.ComponentType<RouteProps<"/search", typeof searchQuery>>;
const everyKind = defineRoutes({
  "/class/:id": { component: UserClass },
  "/wrapped/:id": { component: wrapped },
  "/memo/:id": { component: React.memo(User) },
  "/fc/:id": { component: User as React.FC<RouteProps<"/fc/:id">> },
  "/search": { component: SearchClass, query: searchQuery },
  "/search-wrapped": { component: wrappedSearch, query: searchQuery },
  "/search-lazy": { component: React.lazy(async () => ({ default: Search })), query: searchQuery },
});
export const everyKindSurvives: "/class/:id" extends keyof typeof everyKind ? true : false = true;
// A route can carry its own dialog without upsetting any of that…
const Leave = ({ to, stay, discard, save, isSaving }: ConfirmLeaveProps) => (
  <dialog open>
    {to} <button onClick={stay} /> <button onClick={discard} />
    <button onClick={save} disabled={isSaving || save === undefined} />
  </dialog>
);
export const withDialog = defineRoutes({
  "/users/:id": { component: User, confirmLeave: Leave },
  "/search": { component: Search, query: searchQuery, confirmLeave: Leave },
});
export const withDialogSurvives: Equal<keyof typeof withDialog, "/users/:id" | "/search"> = true;
defineRoutes({
  // @ts-expect-error a redirect shows no page, so there is nothing to leave
  "/": { redirect: "/users", confirmLeave: Leave },
  "/users": { component: Page },
});
defineRoutes({
  // @ts-expect-error the dialog wants something the router does not pass
  "/users": { component: Page, confirmLeave: (_: { message: string }) => null },
});
// …and so is a map that was typed loosely before it got here.
declare const looseMap: RouteMap;
defineRoutes(looseMap);

defineRoutes({
  // @ts-expect-error a class component is held to the route's params too
  "/users/:id": { component: SlugClass },
});
defineRoutes({
  // @ts-expect-error and to the route's query
  "/search": { component: wrappedSearch },
});

defineRoutes({
  // @ts-expect-error the component wants :slug, the route has :id
  "/users/:id": { component: Slug },
});
defineRoutes({
  // @ts-expect-error same, through React.lazy
  "/users/:id": { component: React.lazy(async () => ({ default: Slug })) },
});
defineRoutes({
  // @ts-expect-error an inline component reads a param the route lacks
  "/users/:id": { component: ({ params }) => <p>{params.nope}</p> },
});
defineRoutes({
  // @ts-expect-error a guard reads a param the route lacks
  "/users/:id": { component: User, guard: (params) => params.nope === "" },
});
defineRoutes({
  // @ts-expect-error the component wants a query the route does not declare
  "/search": { component: Search },
});
defineRoutes({
  "/search": {
    component: Search,
    query: {
      q: { type: "string" },
      // @ts-expect-error the component reads page as a number
      page: { type: "string", default: "1" },
      tags: { type: "string[]", default: [] },
    },
  },
});
defineRoutes({
  "/search": {
    component: Search,
    query: {
      q: { type: "string" },
      // @ts-expect-error the component relies on page always having a value
      page: { type: "number" },
      tags: { type: "string[]", default: [] },
    },
  },
});
defineRoutes({
  // @ts-expect-error an inline component reads a query it has not declared
  "/search": { component: ({ query }) => <p>{query.q}</p>, query: searchQuery },
});
defineRoutes({
  "/users": { component: Page },
  // @ts-expect-error redirect to a route that does not exist
  "/": { redirect: "/usres" },
});
defineRoutes({
  "/users/:id": { component: User },
  // @ts-expect-error redirect to a parametric route without params
  "/": { redirect: "/users/:id" },
});
defineRoutes({
  "/users/:id": { component: User },
  // @ts-expect-error a redirect function names a route that does not exist
  "/people/:id": { redirect: ({ id }) => ({ to: "/usres/:id", params: { id } }) },
});
defineRoutes({
  "/search": { component: Search, query: searchQuery },
  // @ts-expect-error redirect with a query key the target does not declare
  "/find": { redirect: { to: "/search", search: { query: "x" } } },
});
defineRoutes({
  "/users": { component: Page },
  // @ts-expect-error a redirect renders nothing, so it has no component
  "/": { redirect: "/users", component: Page },
});

// ─── link / go ────────────────────────────────────────────────────────────────

go(link("/users"));
go(link("/users/:id", { params: { id: "1" }, replace: true, state: { from: "palette" } }));
go(link("/search", { search: { q: undefined, page: 2 } }));
go(link("/files/*", { params: { "*": "docs/readme.md" } }));
// @ts-expect-error unknown route
link("/usres");
// @ts-expect-error a built path is not a route key
link("/users/42");
// @ts-expect-error missing params
link("/users/:id");
// @ts-expect-error wrong param name
link("/users/:id", { params: { idd: "1" } });
// @ts-expect-error wrong value type for the query
link("/search", { search: { page: "2" } });
// @ts-expect-error unknown query key
link("/search", { search: { p: 2 } });
// @ts-expect-error the route declares no query
link("/users", { search: { q: "x" } });
// @ts-expect-error a path string is not a link
go("/users");
// @ts-expect-error neither is a hand-made object, which nothing has checked
go({ to: "/usres" });

// ─── useLink / useBackLink / Link ─────────────────────────────────────────────

export function Row({ id }: { id: string }) {
  const row = useLink("/users/:id", { params: { id } });
  const toList = useLink("/users");
  const back = useBackLink({ fallback: "/users" });
  const backToUser = useBackLink({ fallback: link("/users/:id", { params: { id } }) });
  // @ts-expect-error missing params
  useLink("/users/:id");
  // @ts-expect-error unknown route
  useBackLink({ fallback: "/usres" });
  // @ts-expect-error a parametric fallback needs link(), to carry its params
  useBackLink({ fallback: "/users/:id" });
  // @ts-expect-error unknown param
  void useParams("/users/:id").idd;

  return (
    <>
      <table><tbody><tr {...row}><td><button type="button" {...toList}>All</button></td></tr></tbody></table>
      <a {...back}>Back</a>
      <div {...backToUser} />
      <Link to="/users">All</Link>
      <Link to="/users/:id" params={{ id }}>One</Link>
      <Link to="/search" search={{ q: "router", tags: ["a", "b"] }}>Search</Link>
      <Link to="/files/*" params={{ "*": "a/b" }}>File</Link>
      {/* @ts-expect-error missing params */}
      <Link to="/users/:id">One</Link>
      {/* @ts-expect-error a query goes in search */}
      <Link to="/search?q=x">Search</Link>
      {/* @ts-expect-error unknown query key */}
      <Link to="/search" search={{ nope: "x" }}>Search</Link>
      {/* @ts-expect-error the route declares no query */}
      <Link to="/users" search={{ q: "x" }}>All</Link>
    </>
  );
}

// ─── useDirty ─────────────────────────────────────────────────────────────────

export function Form({ submit }: { submit: () => void }) {
  const markSaved: () => void = useDirty(true, { save: async () => true });
  useDirty(false);
  useDirty(true, { save: () => false });
  // @ts-expect-error a save must say whether it worked
  useDirty(true, { save: submit });
  return <button onClick={markSaved} />;
}
