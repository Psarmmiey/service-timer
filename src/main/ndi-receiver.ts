// Runs in its own process: if the NDI library ever crashes, the timer keeps going.
import type { MessagePortMain } from "electron";
import type { Receiver, ReceivedAudioFrame, ReceivedVideoFrame } from "grandi";
import { pictureKey, type FeedSample, type PictureKey, type PictureMessage, type PictureRequest, type PictureSize, type ReceiverCommand, type ReceiverMessage } from "../shared/monitor";

const REPORT_MS = 1_000;
const WAIT_MS = 500;
/** Slowest gap between pictures sent to a window. Tiles don't need every frame. */
const GAP_MS: Record<PictureSize, number> = { small: 60, large: 25 };
/** A window that hasn't said a picture is drawn in this long has probably lost it. */
const DRAWN_TIMEOUT_MS = 1_000;
/** A silent receiver is started again this often, in case the feed came back somewhere else. */
const RETRY_MS = 15_000;
const LEVEL_MS = 80;

type Viewer = {
  port: MessagePortMain;
  wants: Set<PictureKey>;
  sound?: { source: string; listen: boolean };
  sent: Map<PictureKey, number>;
  waiting: Set<PictureKey>;
  levelAt: number;
};

type Feed = {
  source: string;
  size: PictureSize;
  receiver: Receiver | null;
  address?: string;
  openedAt: number;
  closed: boolean;
  lastFrameAt?: number;
  frames: number[];
  missed: { at: number; total: number }[];
  print?: number;
  printedAt: number;
  unchangedSince?: number;
};

const main = process.parentPort;
const tell = (message: ReceiverMessage) => main.postMessage(message);
const viewers = new Set<Viewer>();
const small = new Map<string, Feed>();
const large = new Map<string, Feed>();
/** Tiles use NDI's small picture, so the real size comes from one full-quality frame. */
const fullShape = new Map<string, { width: number; height: number }>();
let found = new Map<string, string | undefined>();
let watched: string[] = [];
let extraIPs = "";

const { default: ndi } = await import("grandi").catch((error: unknown) => {
  tell({ type: "failed", reason: (error as Error).message });
  throw error;
});

const newFeed = (source: string, size: PictureSize): Feed => ({ source, size, receiver: null, openedAt: 0, closed: false, frames: [], missed: [], printedAt: 0 });

async function run(feed: Feed): Promise<void> {
  while (!feed.closed) {
    const address = found.get(feed.source);
    if (!found.has(feed.source) && !feed.receiver) {
      await pause(WAIT_MS);
      continue;
    }
    const quietSince = Math.max(feed.lastFrameAt ?? 0, feed.openedAt);
    const moved = found.has(feed.source) && address !== feed.address && Date.now() - quietSince > 2_000;
    if (feed.receiver && (moved || (found.has(feed.source) && Date.now() - quietSince > RETRY_MS))) {
      feed.receiver.destroy();
      feed.receiver = null;
    }
    try {
      if (!feed.receiver) {
        feed.receiver = await ndi.receive({
          source: { name: feed.source, urlAddress: address },
          bandwidth: feed.size === "large" ? ndi.Bandwidth.Highest : ndi.Bandwidth.Lowest,
          colorFormat: ndi.ColorFormat.RGBX_RGBA,
          allowVideoFields: false,
          name: "Service Monitor",
        });
        feed.address = address;
        feed.openedAt = Date.now();
        feed.missed = [];
      }
      const frame = await feed.receiver.data({ audioFormat: ndi.AudioFormat.Float32Separate }, WAIT_MS);
      if (feed.closed) break;
      if (frame.type === "video") onVideo(feed, frame);
      else if (frame.type === "audio" && feed.size === "large") onAudio(feed.source, frame);
    } catch (error) {
      console.error(`Receiving ${feed.source} failed`, error);
      feed.receiver?.destroy();
      feed.receiver = null;
      await pause(RETRY_MS / 10);
    }
  }
  feed.receiver?.destroy();
  feed.receiver = null;
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

function onVideo(feed: Feed, frame: ReceivedVideoFrame): void {
  const now = Date.now();
  feed.lastFrameAt = now;
  feed.frames.push(now);
  if (feed.size === "large") fullShape.set(feed.source, { width: frame.xres, height: frame.yres });
  else noteChange(feed, frame, now);
  for (const viewer of viewers) {
    if (feed.size === "small") offer(viewer, pictureKey(feed.source, "small"), frame, now);
    // Until the full picture arrives, the small one fills in.
    const big = large.get(feed.source);
    if (feed.size === "large" || now - (big?.lastFrameAt ?? 0) > 1_000) offer(viewer, pictureKey(feed.source, "large"), frame, now);
  }
}

/** About once a second, a rough fingerprint of the picture, to say how long it has stayed the same. */
function noteChange(feed: Feed, frame: ReceivedVideoFrame, now: number): void {
  if (now - feed.printedAt < REPORT_MS) return;
  feed.printedAt = now;
  let print = 0;
  for (let at = 0; at < frame.data.length; at += 397) print = (Math.imul(print, 31) + frame.data[at]!) | 0;
  if (print === feed.print) return;
  feed.print = print;
  feed.unchangedSince = now;
}

function offer(viewer: Viewer, picture: PictureKey, frame: ReceivedVideoFrame, now: number): void {
  if (!viewer.wants.has(picture)) return;
  const since = now - (viewer.sent.get(picture) ?? 0);
  if (since < GAP_MS[picture.startsWith("large") ? "large" : "small"] || (viewer.waiting.has(picture) && since < DRAWN_TIMEOUT_MS)) return;
  viewer.sent.set(picture, now);
  viewer.waiting.add(picture);
  post(viewer, { type: "picture", picture, width: frame.xres, height: frame.yres, data: pixels(frame) });
}

function pixels(frame: ReceivedVideoFrame): Uint8Array {
  const row = frame.xres * 4;
  const packed = new Uint8Array(row * frame.yres);
  if (frame.lineStrideBytes === row) packed.set(frame.data.subarray(0, packed.length));
  else for (let y = 0; y < frame.yres; y += 1) packed.set(frame.data.subarray(y * frame.lineStrideBytes, y * frame.lineStrideBytes + row), y * row);
  return packed;
}

function onAudio(source: string, frame: ReceivedAudioFrame): void {
  const listeners = [...viewers].filter((viewer) => viewer.sound?.source === source);
  if (!listeners.length) return;
  const now = Date.now();
  const channels = Array.from({ length: Math.min(2, frame.channels) }, (_, index) => {
    const start = frame.data.byteOffset + index * frame.channelStrideInBytes;
    return new Float32Array(frame.data.buffer.slice(start, start + frame.samples * 4) as ArrayBuffer);
  });
  for (const viewer of listeners) {
    if (now - viewer.levelAt >= LEVEL_MS) {
      viewer.levelAt = now;
      post(viewer, { type: "level", source, levels: channels.map((samples) => samples.reduce((peak, value) => Math.max(peak, Math.abs(value)), 0)) });
    }
    if (viewer.sound?.listen) post(viewer, { type: "sound", source, rate: frame.sampleRate, channels });
  }
}

function post(viewer: Viewer, message: PictureMessage): void {
  viewer.port.postMessage(message);
}

function addViewer(port: MessagePortMain): void {
  const viewer: Viewer = { port, wants: new Set(), sent: new Map(), waiting: new Set(), levelAt: 0 };
  viewers.add(viewer);
  port.on("message", ({ data }) => {
    const request = data as PictureRequest;
    if (request.type === "drawn") {
      viewer.waiting.delete(request.picture);
      return;
    }
    viewer.wants = new Set(request.pictures);
    viewer.sound = request.sound;
    syncLarge();
  });
  port.on("close", () => {
    viewers.delete(viewer);
    syncLarge();
  });
  port.start();
}

function sync(feeds: Map<string, Feed>, sources: string[], size: PictureSize): void {
  for (const [source, feed] of feeds) {
    if (sources.includes(source)) continue;
    feed.closed = true;
    feeds.delete(source);
  }
  for (const source of sources) {
    if (feeds.has(source)) continue;
    const feed = newFeed(source, size);
    feeds.set(source, feed);
    void run(feed);
  }
}

/** Full quality is heavy on the network, so it only runs while a window shows that feed large. */
function syncLarge(): void {
  const sources = watched.filter((source) => [...viewers].some((viewer) => viewer.wants.has(pictureKey(source, "large"))));
  sync(large, sources, "large");
}

async function look(): Promise<void> {
  for (;;) {
    const from = extraIPs;
    const finder = await ndi.find({ showLocalSources: true, extraIPs: from || undefined });
    while (from === extraIPs) {
      await finder.wait(REPORT_MS);
      found = new Map(finder.sources().map((source) => [source.name, source.urlAddress]));
    }
    finder.destroy();
  }
}

/** One full-quality frame from each feed, one feed at a time, to learn its real size. */
async function measure(): Promise<void> {
  for (;;) {
    await pause(REPORT_MS);
    const source = watched.find((name) => !fullShape.has(name) && Date.now() - (small.get(name)?.lastFrameAt ?? 0) < 1_000);
    if (!source || large.has(source)) continue;
    const receiver = await ndi.receive({ source: { name: source, urlAddress: found.get(source) }, bandwidth: ndi.Bandwidth.Highest, colorFormat: ndi.ColorFormat.Fastest, name: "Service Monitor" });
    try {
      const frame = await receiver.video(3_000);
      // The fastest format hands over each half of an interlaced picture by itself.
      const half = frame.frameFormatType === ndi.FrameType.Field0 || frame.frameFormatType === ndi.FrameType.Field1;
      fullShape.set(source, { width: frame.xres, height: frame.yres * (half ? 2 : 1) });
    } catch {
      await pause(RETRY_MS);
    } finally {
      receiver.destroy();
    }
  }
}

function sample(feed: Feed, now: number): FeedSample {
  feed.frames = feed.frames.filter((at) => now - at < 5_000);
  const span = feed.frames.length > 1 ? feed.frames.at(-1)! - feed.frames[0]! : 0;
  const total = feed.receiver?.performance().dropped.videoFrames ?? 0;
  feed.missed = [...feed.missed.filter((entry) => now - entry.at <= 60_000), { at: now, total }];
  return {
    connected: (feed.receiver?.connections() ?? 0) > 0,
    lastFrameAt: feed.lastFrameAt,
    fps: span > 0 ? Math.round(((feed.frames.length - 1) * 1000) / span) : undefined,
    ...fullShape.get(feed.source),
    missedLastMinute: Math.max(0, total - feed.missed[0]!.total),
    unchangedSince: feed.unchangedSince,
  };
}

setInterval(() => {
  const now = Date.now();
  tell({ type: "report", found: [...found.keys()].sort(), feeds: Object.fromEntries([...small].map(([source, feed]) => [source, sample(feed, now)])) });
}, REPORT_MS);

main.on("message", ({ data, ports }) => {
  const command = data as ReceiverCommand;
  if (command.type === "pictures") {
    if (ports[0]) addViewer(ports[0]);
    return;
  }
  extraIPs = command.extraIPs;
  watched = command.sources;
  sync(small, watched, "small");
  syncLarge();
});

if (!ndi.initialize()) {
  tell({ type: "failed", reason: "This computer's processor can't run NDI." });
} else {
  void look().catch((error: unknown) => tell({ type: "failed", reason: (error as Error).message }));
  void measure().catch((error: unknown) => console.error("Measuring a feed failed", error));
  tell({ type: "ready" });
}
