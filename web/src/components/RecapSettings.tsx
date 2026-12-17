import { useEffect, useState } from "react";
import { api, type RecapGap } from "../api";
import { shortDate } from "../historyFormat";
import { toast } from "./Toasts";

const OPTIONS: [RecapGap, string][] = [
  [3, "After 3 days away"],
  [7, "After a week away"],
  [14, "After two weeks away"],
  [0, "Never"],
];

/** Settings for Since you were last here (session 17): how long away before it shows. */
export default function RecapSettings() {
  const [gap, setGap] = useState<RecapGap | null>(null);
  const [lastVisit, setLastVisit] = useState<string | null>(null);

  useEffect(() => {
    api
      .recapSettings()
      .then((s) => {
        setGap(s.gapDays);
        setLastVisit(s.lastVisit);
      })
      .catch(() => {});
  }, []);

  async function change(next: RecapGap) {
    const before = gap;
    setGap(next);
    try {
      await api.saveRecapSettings(next);
    } catch (err) {
      setGap(before);
      toast(err instanceof Error ? err.message : "Couldn’t save that");
    }
  }

  return (
    <div className="settings-card">
      <h3>Since you were last here</h3>
      <p className="hint">
        A short recap when you open the app after a while: what you played and finished, a game
        that&rsquo;s stalled, and tonight&rsquo;s pick. It&rsquo;s counted from the last time it was
        shown, so it comes once per gap however often you open the app.
        {lastVisit && ` Last shown ${shortDate(lastVisit, true)}.`}
      </p>
      <div className="row">
        <label>
          Show it{" "}
          <select
            value={gap ?? ""}
            disabled={gap === null}
            onChange={(e) => void change(Number(e.target.value) as RecapGap)}
          >
            {OPTIONS.map(([days, label]) => (
              <option key={days} value={days}>
                {label}
              </option>
            ))}
          </select>
        </label>
      </div>
    </div>
  );
}
