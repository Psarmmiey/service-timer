import type { ArrangedInput } from "./vmix";

/** A feed that goes quiet while still connected may only be slow, so it gets longer than one that has gone. */
const GONE_MS = 3_000;
const QUIET_MS = 10_000;
/** No word from the receiver for this long means the computer slept, not that every feed died. */
const ASLEEP_MS = 5_000;
const WAKE_GRACE_MS = 10_000;
export const MAX_FEEDS = 30;

export type MonitorFeed = {
  /** The NDI name on the network, for example "MSI (EasyWorship - Live)". */
  source: string;
  name: string;
  watch: boolean;
  /** Where it goes: "easyworship", or "vmix:" and the input key. Worked out from vMix when not set. */
  to?: string;
};

export type MonitorSettings = {
  feeds: MonitorFeed[];
  /** Also show a stopped feed on Stream, never on the Timer. Default on. */
  warnElsewhere?: boolean;
  chime?: boolean;
};

/** What the receiver knows about one feed, sent about once a second. */
export type FeedSample = {
  connected: boolean;
  lastFrameAt?: number;
  fps?: number;
  width?: number;
  height?: number;
  missedLastMinute: number;
  unchangedSince?: number;
};

export type FeedReport = { found: string[]; feeds: Record<string, FeedSample> };

/** waiting: nothing has arrived since the app opened, which is normal before EasyWorship is open. */
export type FeedHealth = "waiting" | "good" | "stopped";

export type FeedTrack = {
  health: FeedHealth;
  since?: number;
  stoppedAt?: number;
  dismissed?: boolean;
  stops: { at: number; ms: number }[];
  sample?: FeedSample;
};

export type Tracking = { feeds: Record<string, FeedTrack>; reportedAt?: number; graceUntil?: number };

export type FeedStatus = MonitorFeed & FeedTrack & { found: boolean };

export type MonitorStatus = {
  /** Why feeds can't be received at all, in words a volunteer can act on. */
  problem?: string;
  found: string[];
  feeds: FeedStatus[];
  /** The full-screen window: one feed, or every feed when source is missing. */
  showing?: { source?: string; displayId: number };
};

export type PictureSize = "small" | "large";
export type PictureKey = `${PictureSize}|${string}`;
export const pictureKey = (source: string, size: PictureSize): PictureKey => `${size}|${source}`;

/** Between a window and the receiver, over their own port, so pictures never pass through the timer. */
export type PictureRequest =
  | { type: "want"; pictures: PictureKey[]; sound?: { source: string; listen: boolean } }
  | { type: "drawn"; picture: PictureKey };
export type PictureMessage =
  | { type: "picture"; picture: PictureKey; width: number; height: number; data: Uint8Array }
  | { type: "level"; source: string; levels: number[] }
  | { type: "sound"; source: string; rate: number; channels: Float32Array[] };

export type ReceiverCommand = { type: "watch"; sources: string[]; extraIPs: string } | { type: "pictures" };
export type ReceiverMessage = { type: "ready" } | ({ type: "report" } & FeedReport) | { type: "failed"; reason: string };

export function track(previous: Tracking, report: FeedReport, sources: string[], now: number): Tracking {
  const slept = previous.reportedAt !== undefined && now - previous.reportedAt > ASLEEP_MS;
  const graceUntil = slept ? now + WAKE_GRACE_MS : previous.graceUntil;
  const feeds: Record<string, FeedTrack> = {};
  for (const source of sources) {
    feeds[source] = trackOne(previous.feeds[source] ?? { health: "waiting", stops: [] }, report.feeds[source], now, now < (graceUntil ?? 0));
  }
  return { feeds, reportedAt: now, graceUntil };
}

function trackOne(before: FeedTrack, sample: FeedSample | undefined, now: number, grace: boolean): FeedTrack {
  const last = sample?.lastFrameAt;
  const quietFor = last === undefined ? Infinity : now - last;
  const arriving = quietFor < (sample?.connected ? QUIET_MS : GONE_MS);
  // Keep the last known picture size after the receiver starts again.
  const next = { ...before, sample: sample ?? before.sample };
  if (before.health === "stopped") {
    if (!arriving || last === undefined || last <= (before.stoppedAt ?? 0)) return next;
    const at = before.stoppedAt ?? now;
    return { health: "good", since: before.since, stops: [...before.stops, { at, ms: last - at }].slice(-50), sample: next.sample };
  }
  if (arriving) return { ...next, health: "good", since: before.since ?? now };
  if (before.health === "good" && !grace) return { ...next, health: "stopped", stoppedAt: last ?? before.sample?.lastFrameAt ?? now, dismissed: false };
  return next;
}

export function dismissStopped(tracking: Tracking): Tracking {
  return {
    ...tracking,
    feeds: Object.fromEntries(Object.entries(tracking.feeds).map(([source, feed]) => [source, feed.health === "stopped" ? { ...feed, dismissed: true } : feed])),
  };
}

export function stoppedFeeds(status: MonitorStatus): FeedStatus[] {
  return status.feeds.filter((feed) => feed.watch && feed.health === "stopped" && !feed.dismissed);
}

/** NDI names look like "COMPUTER (Stream)". */
export function splitSource(source: string): { computer: string; stream: string } {
  const match = /^(.*?) \((.*)\)$/.exec(source);
  return match ? { computer: match[1]!, stream: match[2]! } : { computer: "", stream: source };
}

export function appOf(source: string): "EasyWorship" | "vMix" | undefined {
  const { stream } = splitSource(source);
  return /easy\s*worship/i.test(stream) ? "EasyWorship" : /vmix/i.test(stream) ? "vMix" : undefined;
}

/** The vMix input that shows this feed: the one chosen, or the one whose name says so. */
export function vmixInputFor(feed: Pick<MonitorFeed, "source" | "to">, inputs: ArrangedInput[]): ArrangedInput | undefined {
  if (feed.to === "easyworship") return undefined;
  if (feed.to) return inputs.find((input) => `vmix:${input.key}` === feed.to);
  return inputs.find((input) => input.type.toLowerCase() === "ndi" && (input.ndiSource === feed.source || input.title.includes(feed.source)));
}

export function routeOf(feed: Pick<MonitorFeed, "source" | "to">, inputs: ArrangedInput[]): string {
  const from = appOf(feed.source) ?? splitSource(feed.source).stream;
  const to = feed.to === "easyworship" ? "EasyWorship" : feed.to || vmixInputFor(feed, inputs) ? "vMix" : undefined;
  return to && to !== from ? `${from} to ${to}` : `From ${from}`;
}

export function ago(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  if (seconds < 60) return `${seconds} s`;
  const minutes = Math.floor(seconds / 60);
  return minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

function listNames(names: string[]): string {
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

export function warningFor(stopped: FeedStatus[], now: number): { title: string; detail: string } {
  const title = `${listNames(stopped.map((feed) => feed.name))} ${stopped.length === 1 ? "has" : "have"} stopped.`;
  const computers = [...new Set(stopped.map((feed) => splitSource(feed.source).computer))];
  if (stopped.length > 1) {
    return { title, detail: computers.length === 1 && computers[0] ? `They all come from ${computers[0]}, so check that computer first.` : "They come from different computers, so check the network first." };
  }
  const feed = stopped[0]!;
  return { title, detail: `Nothing has arrived from ${appOf(feed.source) ?? feed.source} for ${ago(now - (feed.stoppedAt ?? now))}.` };
}

/** Rows and columns that show this many feeds as large as possible. */
export function wallColumns(count: number): number {
  return count <= 1 ? 1 : count <= 4 ? 2 : 3;
}

export function isMonitorSettings(value: unknown): value is MonitorSettings {
  if (typeof value !== "object" || value === null) return false;
  const { feeds, warnElsewhere, chime } = value as Record<string, unknown>;
  return Array.isArray(feeds) && feeds.length <= 200
    && feeds.every((feed: unknown) => {
      if (typeof feed !== "object" || feed === null) return false;
      const { source, name, watch, to } = feed as Record<string, unknown>;
      return typeof source === "string" && source.length > 0 && source.length <= 300
        && typeof name === "string" && name.length > 0 && name.length <= 60
        && typeof watch === "boolean"
        && (to === undefined || (typeof to === "string" && to.length <= 200));
    })
    && feeds.filter((feed: MonitorFeed) => feed.watch).length <= MAX_FEEDS
    && [warnElsewhere, chime].every((choice) => choice === undefined || typeof choice === "boolean");
}
