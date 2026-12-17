import { useEffect, useRef, useState } from "react";
import { api, type Recap } from "./api";
import RecapCard from "./components/RecapCard";
import Continue from "./pages/Continue";
import Friends from "./pages/Friends";
import History from "./pages/History";
import Library from "./pages/Library";
import Toasts from "./components/Toasts";
import Recommend from "./pages/Recommend";
import Shortlist from "./pages/Shortlist";
import Stats from "./pages/Stats";
import Settings from "./pages/Settings";
import { readUrl, writeUrl } from "./urlState";

type Page =
  "friends" | "continue" | "recommend" | "shortlist" | "library" | "stats" | "history" | "settings";

const PAGES: [Page, string][] = [
  ["recommend", "What next?"],
  ["continue", "Continue"],
  ["shortlist", "Shortlist"],
  ["library", "Library"],
  ["friends", "Friends"],
  ["stats", "Stats"],
  ["history", "History"],
  ["settings", "Settings"],
];

const DEFAULT_PAGE: Page = "recommend";

function initialPage(): Page {
  const view = readUrl().get("view");
  return PAGES.some(([key]) => key === view) ? (view as Page) : DEFAULT_PAGE;
}

export default function App() {
  const [page, setPage] = useState<Page>(initialPage);

  // Without the tab in the URL, a bookmarked Library view would still open on
  // the Recommend page and drop its filters.
  // Since you were last here (session 17). Asked once per page load: the
  // server records it as shown when it answers, so the ref keeps React's
  // development double-run of effects from asking twice and getting nothing
  // the second time. A failure just means no recap.
  const [recap, setRecap] = useState<Recap | null>(null);
  const askedForRecap = useRef(false);
  useEffect(() => {
    if (askedForRecap.current) return;
    askedForRecap.current = true;
    api
      .openRecap()
      .then((r) => setRecap(r.recap))
      .catch(() => {});
  }, []);

  function dismissRecap() {
    if (!recap) return;
    setRecap(null);
    void api.dismissRecap(recap.shownAt).catch(() => {});
  }

  useEffect(() => {
    writeUrl({ view: page === DEFAULT_PAGE ? null : page });
  }, [page]);

  return (
    <>
      <header className="app-header">
        <h1>
          whatGames<span>Next</span>
        </h1>
        <nav className="nav" aria-label="Main">
          {PAGES.map(([key, label]) => (
            <button
              key={key}
              // Navigation rather than tabs, so the active page is announced
              // with aria-current instead of a tablist's aria-selected.
              aria-current={page === key ? "page" : undefined}
              className={page === key ? "active" : ""}
              onClick={() => setPage(key)}
            >
              {label}
            </button>
          ))}
        </nav>
      </header>
      <main>
        {recap && (
          <RecapCard
            recap={recap}
            onDismiss={dismissRecap}
            onOpen={(target) => {
              dismissRecap();
              setPage(target);
            }}
          />
        )}
        {page === "recommend" && <Recommend />}
        {page === "continue" && <Continue />}
        {page === "shortlist" && <Shortlist />}
        {page === "library" && <Library />}
        {page === "friends" && <Friends />}
        {page === "stats" && <Stats />}
        {page === "history" && <History />}
        {page === "settings" && <Settings />}
      </main>
      <Toasts />
    </>
  );
}
