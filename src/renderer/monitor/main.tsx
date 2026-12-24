import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import type { AppState } from "../../shared/ipc";
import { stoppedFeeds, wallColumns, warningFor } from "../../shared/monitor";
import { FeedPicture, wallStyle } from "../shared/feed-pictures";
import "../shared/global.css";

const LABEL_MS = 5_000;

function FullScreen() {
  const [state, setState] = useState<AppState | null>(null);
  const [label, setLabel] = useState(true);
  useEffect(() => window.api.onState(setState), []);
  useEffect(() => {
    let timer = setTimeout(() => setLabel(false), LABEL_MS);
    const show = () => {
      setLabel(true);
      clearTimeout(timer);
      timer = setTimeout(() => setLabel(false), LABEL_MS);
    };
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") window.api.send({ type: "closeFeed" }); };
    window.addEventListener("pointermove", show);
    window.addEventListener("keydown", close);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pointermove", show);
      window.removeEventListener("keydown", close);
    };
  }, []);
  if (!state?.monitor.showing) return null;

  const { monitor } = state;
  const { source } = state.monitor.showing;
  const feeds = monitor.feeds.filter((feed) => (source ? feed.source === source : feed.watch));
  const stopped = stoppedFeeds(monitor);
  const warning = stopped.length ? warningFor(stopped, state.now) : null;
  return (
    <main className={`relative flex h-screen flex-col bg-[#000] text-[#fafafa] ${label ? "" : "cursor-none"}`}>
      {monitor.problem || warning ? (
        <div role="alert" className="shrink-0 bg-red-700 px-5 py-2.5 text-lg">{monitor.problem ?? <><strong>{warning!.title}</strong> {warning!.detail}</>}</div>
      ) : null}
      <div className="grid min-h-0 flex-1 gap-1 overflow-y-auto" style={wallStyle(feeds.length, wallColumns(feeds.length), 360)}>
        {feeds.map((feed) => (
          <figure key={feed.source} className="relative min-h-0 overflow-hidden bg-[#0b0b0c]">
            <FeedPicture source={feed.source} size={source ? "large" : "small"} className={feed.health === "stopped" ? "opacity-30 grayscale" : ""} />
            {source ? null : <figcaption className={`absolute bottom-2 left-2 rounded px-2 py-1 text-sm font-semibold ${feed.health === "stopped" ? "bg-red-700" : "bg-black/70"}`}>{feed.name}{feed.health === "good" ? "" : feed.health === "stopped" ? ": stopped" : ": not sending yet"}</figcaption>}
          </figure>
        ))}
      </div>
      {label ? <span className="absolute left-4 top-4 rounded-md bg-black/70 px-3 py-1.5 text-sm">{source ? `${feeds[0]?.name ?? source} · ` : ""}Esc to close</span> : null}
    </main>
  );
}

const root = document.getElementById("root");
if (root) {
  createRoot(root).render(
    <StrictMode>
      <FullScreen />
    </StrictMode>,
  );
}
