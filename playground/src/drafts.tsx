/**
 * Unsaved changes: a draft that reports itself dirty, and the app's own
 * dialog, declared once in App.tsx (`config.confirmLeave`).
 */
import React, { useLayoutEffect, useRef, useState } from "react";
import {
  Link,
  go,
  link,
  useDirty,
  type ConfirmLeaveProps,
  type RouteProps,
} from "@mikrostack/router";

/** Stands in for a server. */
const saved = new Map<string, string>([["1", "Groceries"], ["2", "Ideas"]]);

export function DraftPage({ params: { id } }: RouteProps<"/drafts/:id">) {
  // Another draft is another form.
  return <DraftForm key={id} id={id} />;
}

function DraftForm({ id }: { id: string }) {
  const [title, setTitle] = useState(saved.get(id) ?? "");
  const [error, setError] = useState("");
  const isDirty = title !== (saved.get(id) ?? "");

  /** Says whether it saved: a draft without a title is refused. */
  const save = async (): Promise<boolean> => {
    if (title.trim() === "") {
      setError("A title is needed.");
      return false;
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
    saved.set(id, title);
    setError("");
    return true;
  };

  const markSaved = useDirty(isDirty, { save });

  return (
    <div className="card">
      <h2>useDirty · draft {id}</h2>
      <p>
        Change the title, then leave by any route: a link, browser back, the other draft. Changing
        only the query, or opening a workspace, does not ask.
      </p>
      <form
        className="row"
        onSubmit={(e) => {
          e.preventDefault();
          void save().then((isSaved) => {
            if (!isSaved) return;
            markSaved();
            go(link("/"));
          });
        }}
      >
        <input
          data-testid="title"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder="Title"
        />
        <button type="submit" className="primary">Save and close</button>
        <span data-testid="dirty">{isDirty ? "unsaved" : "saved"}</span>
        <span role="status">{error}</span>
      </form>
      <p className="row">
        <Link to="/drafts/:id" params={{ id: "1" }}>Draft 1</Link>
        <Link to="/drafts/:id" params={{ id: "2" }}>Draft 2</Link>
      </p>
    </div>
  );
}

export function UnsavedChangesDialog({ to, stay, discard, save, isSaving }: ConfirmLeaveProps) {
  const ref = useRef<HTMLDialogElement>(null);
  // Closing is what returns focus to the form, and it has to happen before
  // React removes the element: a layout effect, not a passive one.
  useLayoutEffect(() => {
    const dialog = ref.current;
    dialog?.showModal();
    return () => dialog?.close();
  }, []);

  return (
    <dialog ref={ref} className="card" onCancel={stay} aria-labelledby="unsaved-title">
      <h3 id="unsaved-title">Leave without saving?</h3>
      <p>
        You are heading to <code data-testid="leaving-to">{to}</code>.
      </p>
      <div className="row">
        <button onClick={stay}>Keep editing</button>
        <button className="danger" onClick={discard} disabled={isSaving}>Discard</button>
        {save && (
          <button className="primary" onClick={save} disabled={isSaving}>
            {isSaving ? "Saving…" : "Save and leave"}
          </button>
        )}
      </div>
    </dialog>
  );
}
