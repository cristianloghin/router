// Declarative navigation: rows that are links, a Back control that is a link,
// a redirect in the route map, and a query delivered as a prop.

import React, { useState } from "react";
import {
  Link,
  defineQuery,
  go,
  link,
  useBackLink,
  useLink,
  useQueryState,
  type RouteProps,
} from "@mikrostack/router";

const CAMERAS = [
  { id: "c1", name: "Loading dock", site: "North" },
  { id: "c2", name: "Reception", site: "North" },
  { id: "c3", name: "Car park", site: "South" },
];

export const camerasQuery = defineQuery({
  site: { type: "string" },
  sort: { type: "string", default: "name" },
});

export const cameraQuery = defineQuery({
  tab: { type: "string", default: "live" },
});

// A row is a component of its own because useLink is a hook. The <Link> in
// the first cell is what keyboards and screen readers use; the row only makes
// the target bigger, so it takes the mouse handlers and leaves the rest.
function CameraRow({ camera }: { camera: (typeof CAMERAS)[number] }) {
  const { onClick, onAuxClick, onMouseDown } = useLink("/cameras/:id", {
    params: { id: camera.id },
  });
  const [starred, setStarred] = useState(false);
  return (
    <tr className="clickable" data-testid={`row-${camera.id}`} {...{ onClick, onAuxClick, onMouseDown }}>
      <td><Link to="/cameras/:id" params={{ id: camera.id }}>{camera.name}</Link></td>
      <td>{camera.site}</td>
      <td>
        <button onClick={() => setStarred((s) => !s)}>{starred ? "★ starred" : "☆ star"}</button>
      </td>
    </tr>
  );
}

// Nothing in the card is a link of its own, so the card is one, entirely.
function CameraCard({ camera }: { camera: (typeof CAMERAS)[number] }) {
  return (
    <div
      className="card clickable"
      data-testid={`card-${camera.id}`}
      {...useLink("/cameras/:id", { params: { id: camera.id }, search: { tab: "events" } })}
    >
      {camera.name} — events
    </div>
  );
}

export function Cameras({ query }: RouteProps<"/cameras", typeof camerasQuery>) {
  // Reading comes from the route; useQueryState is for writing.
  const [, setQuery] = useQueryState(camerasQuery);
  const cameras = CAMERAS
    .filter((c) => !query.site || c.site === query.site)
    .sort((a, b) => (query.sort === "site" ? a.site.localeCompare(b.site) : a.name.localeCompare(b.name)));

  return (
    <div className="card">
      <h2>Cameras</h2>
      <p>
        <code>query</code> prop: <code data-testid="query">{JSON.stringify(query)}</code>
      </p>
      <div className="row">
        <Link to="/cameras" search={{ site: undefined }}>All sites</Link>
        <Link to="/cameras" search={{ site: "North" }}>North</Link>
        <Link to="/cameras" search={{ site: "South" }}>South</Link>
        <button onClick={() => setQuery({ sort: query.sort === "site" ? "name" : "site" })}>
          sort by {query.sort === "site" ? "name" : "site"}
        </button>
      </div>
      <table>
        <tbody>{cameras.map((c) => <CameraRow key={c.id} camera={c} />)}</tbody>
      </table>
      <div className="row">{cameras.map((c) => <CameraCard key={c.id} camera={c} />)}</div>
      <div className="row">
        <Link to="/monitoring/:id" params={{ id: "c1" }}>Old URL (/monitoring/c1 redirects)</Link>
        <button onClick={() => go(link("/cameras/:id", { params: { id: "c3" } }))}>
          go(link(…)) — nothing to click
        </button>
      </div>
    </div>
  );
}

export function Camera({ params, query }: RouteProps<"/cameras/:id", typeof cameraQuery>) {
  const back = useBackLink({ fallback: "/cameras" });
  const camera = CAMERAS.find((c) => c.id === params.id);
  return (
    <div className="card">
      <a data-testid="back" {...back}>← Back ({back.href})</a>
      <h2>{camera?.name ?? "Unknown camera"}</h2>
      <div className="row">
        <Link to="/cameras/:id" params={params} search={{ tab: "live" }}>Live</Link>
        <Link to="/cameras/:id" params={params} search={{ tab: "events" }}>Events</Link>
      </div>
      <p>Tab: <code data-testid="tab">{query.tab}</code></p>
    </div>
  );
}
