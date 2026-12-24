import { MessageChannelMain, utilityProcess, type UtilityProcess, type WebContents } from "electron";
import { dismissStopped, track, type FeedStatus, type MonitorFeed, type MonitorStatus, type ReceiverCommand, type ReceiverMessage, type Tracking } from "../shared/monitor";

const RESTART_MS = 1_000;
/** This many stops within a minute means starting it again isn't helping. */
const GIVE_UP_AFTER = 4;
const SLOW_RETRY_MS = 60_000;
const RESTART_GRACE_MS = 10_000;
const SILENT_MS = 15_000;

export type NdiMonitorOptions = {
  receiverPath: string;
  getFeeds: () => MonitorFeed[];
  /** Computers to ask directly, for networks that block NDI's own discovery. */
  getExtraIPs: () => string;
  onChange: () => void;
};

export type NdiMonitor = {
  start: () => void;
  stop: () => void;
  /** Call when the feeds or addresses change. */
  sync: () => void;
  status: () => Omit<MonitorStatus, "showing">;
  dismiss: () => void;
  /** Give a window its own line to the receiver for pictures. */
  connect: (window: WebContents) => void;
};

export function createNdiMonitor(options: NdiMonitorOptions): NdiMonitor {
  let receiver: UtilityProcess | null = null;
  let ready = false;
  let wanted = false;
  let restartTimer: NodeJS.Timeout | null = null;
  let watchdog: NodeJS.Timeout | null = null;
  let heardAt = 0;
  let exits: number[] = [];
  let problem: string | undefined;
  let found: string[] = [];
  let tracking: Tracking = { feeds: {} };
  const windows = new Set<WebContents>();

  const watched = () => options.getFeeds().filter((feed) => feed.watch).map((feed) => feed.source);
  const tell = (command: ReceiverCommand, ports: Electron.MessagePortMain[] = []) => receiver?.postMessage(command, ports);

  const sync = () => {
    if (ready) tell({ type: "watch", sources: watched(), extraIPs: options.getExtraIPs() });
  };

  const joinPictures = (window: WebContents) => {
    if (!ready || window.isDestroyed()) return;
    const { port1, port2 } = new MessageChannelMain();
    tell({ type: "pictures" }, [port1]);
    window.postMessage("monitor:pictures", null, [port2]);
  };

  const onMessage = (message: ReceiverMessage) => {
    heardAt = Date.now();
    if (message.type === "ready") {
      ready = true;
      problem = undefined;
      // Feeds need a moment to come back after the receiver starts again; that isn't a stop.
      tracking = { ...tracking, graceUntil: Date.now() + RESTART_GRACE_MS };
      sync();
      windows.forEach(joinPictures);
    } else if (message.type === "failed") {
      console.error("NDI could not start:", message.reason);
      problem = "NDI couldn't start on this computer. Close and reopen Service Timer. If it keeps happening, reinstall it.";
    } else {
      found = message.found;
      tracking = track(tracking, message, watched(), Date.now());
    }
    options.onChange();
  };

  const launch = () => {
    restartTimer = null;
    heardAt = Date.now();
    // Every feed being read keeps a thread busy, and Node only has four unless told otherwise.
    const started = utilityProcess.fork(options.receiverPath, [], { serviceName: "NDI receiver", env: { ...process.env, UV_THREADPOOL_SIZE: "72" } });
    receiver = started;
    started.on("message", (message: ReceiverMessage) => { if (receiver === started) onMessage(message); });
    started.on("exit", (code) => {
      if (receiver !== started) return;
      receiver = null;
      ready = false;
      if (!wanted) return;
      const now = Date.now();
      exits = [...exits.filter((at) => now - at < 60_000), now];
      const stuck = exits.length >= GIVE_UP_AFTER;
      console.error(`The NDI receiver stopped (${code})`);
      problem ??= stuck ? "Monitor keeps stopping on this computer, so feeds aren't being watched. It tries again every minute." : "Monitor stopped and is starting again.";
      restartTimer = setTimeout(launch, stuck ? SLOW_RETRY_MS : RESTART_MS);
      options.onChange();
    });
  };

  return {
    start() {
      if (wanted) return;
      wanted = true;
      launch();
      watchdog = setInterval(() => {
        const quietFor = Date.now() - heardAt;
        // Much longer than one check means this computer was asleep, not that the receiver is stuck.
        if (receiver && quietFor > SILENT_MS && quietFor < SILENT_MS * 3) receiver.kill();
      }, SILENT_MS / 3);
    },
    stop() {
      wanted = false;
      if (restartTimer) clearTimeout(restartTimer);
      if (watchdog) clearInterval(watchdog);
      restartTimer = null;
      watchdog = null;
      const running = receiver;
      receiver = null;
      ready = false;
      running?.kill();
      exits = [];
      problem = undefined;
      found = [];
      tracking = { feeds: {} };
    },
    sync,
    status: () => ({
      problem,
      found,
      feeds: options.getFeeds().map((feed): FeedStatus => ({ health: "waiting", stops: [], ...tracking.feeds[feed.source], ...feed, found: found.includes(feed.source) })),
    }),
    dismiss() {
      tracking = dismissStopped(tracking);
      options.onChange();
    },
    connect(window) {
      if (!windows.has(window)) {
        windows.add(window);
        window.once("destroyed", () => windows.delete(window));
      }
      joinPictures(window);
    },
  };
}
