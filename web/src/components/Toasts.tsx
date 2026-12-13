import { useEffect, useState } from "react";

/**
 * Minimal toast notifications for errors that would otherwise be swallowed
 * (background fetches with no natural place in the layout for an error).
 * Call toast("message") from anywhere; <Toasts /> renders them in App.
 *
 * An optional action puts one button on the toast, for an undo that has to
 * outlive the thing it undoes: a recommendation card snoozed with Not tonight
 * is gone from the list before anyone could click Undo on it.
 */

export interface ToastAction {
  label: string;
  onClick: () => void;
}

type Listener = (message: string, action?: ToastAction) => void;
let listener: Listener | null = null;

export function toast(message: string, action?: ToastAction) {
  listener?.(message, action);
}

interface Entry {
  id: number;
  message: string;
  action?: ToastAction;
}

let nextId = 1;

export default function Toasts() {
  const [entries, setEntries] = useState<Entry[]>([]);

  useEffect(() => {
    listener = (message, action) => {
      const id = nextId++;
      setEntries((e) => [...e, { id, message, action }]);
      // Longer with an action: reading "not tonight" and then finding Undo
      // takes a moment more than reading an error does.
      setTimeout(() => setEntries((e) => e.filter((t) => t.id !== id)), action ? 10_000 : 6000);
    };
    return () => {
      listener = null;
    };
  }, []);

  if (!entries.length) return null;
  return (
    <div className="toasts" role="status" aria-live="polite">
      {entries.map((t) => (
        <div key={t.id} className={t.action ? "toast has-action" : "toast"}>
          {t.message}
          {t.action && (
            <button
              className="toast-action"
              onClick={() => {
                // One click is the whole point; a second would undo twice.
                setEntries((e) => e.filter((x) => x.id !== t.id));
                t.action!.onClick();
              }}
            >
              {t.action.label}
            </button>
          )}
          <button
            aria-label="Dismiss notification"
            onClick={() => setEntries((e) => e.filter((x) => x.id !== t.id))}
          >
            ×
          </button>
        </div>
      ))}
    </div>
  );
}
