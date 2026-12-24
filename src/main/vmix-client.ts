import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { callUrl, parseVmixXml, stateUrl, type ArrangedInput, type VmixCall, type VmixState } from "../shared/vmix";

const POLL_MS = 500;
const REQUEST_TIMEOUT_MS = 1500;
/** One snapshot every this often, shared out between inputs. */
const SNAPSHOT_EVERY_MS = 350;
/** Time for vMix to finish writing a snapshot file before we read it. */
const SNAPSHOT_SETTLE_MS = 450;

/** Missed reads in a row before saying the connection is lost; one slow answer is normal under load. */
const MISSES_BEFORE_LOST = 2;
/** Card pictures are small; Preview and Live fill much more of the screen. */
const CARD_WIDTH = 384;
const PANE_WIDTH = 960;

/** After a drop, state is the last known one, so the console can stay on screen. */
export type VmixConnection = { connected: boolean; error?: string; state?: VmixState };

export type VmixClientOptions = {
  getUrl: () => string;
  /** The church's arrangement, to know which inputs deserve a picture. */
  getInputs: (state: VmixState) => ArrangedInput[];
  onChange: () => void;
  /** Panes showing real video, which need no snapshots. */
  videoPlaying?: () => { live: boolean; preview: boolean };
  /** Folder vMix can write snapshots into (it runs on the same computer). */
  snapshotDir: string;
  /** vMix writes snapshots to its own disk, so there are no pictures when it is on another computer. */
  canSnapshot?: () => boolean;
  /** Read a snapshot file and return a JPEG data URL no wider than width, or null if it isn't ready. */
  makeThumb: (path: string, width: number) => Promise<string | null>;
};

export type VmixClient = {
  start: () => void;
  stop: () => void;
  connection: () => VmixConnection;
  send: (calls: VmixCall[]) => Promise<void>;
  /**
   * Read vMix's state now; false if vMix didn't answer. force: wait for a fresh read even if
   * one is already in flight.
   */
  refresh: (force?: boolean) => Promise<boolean>;
  thumb: (key: string) => string | null;
  /** key → when its picture last changed, so the window knows to fetch it again. */
  thumbVersions: () => Record<string, number>;
};

class VmixError extends Error {}

/** Why vMix can't be read, in words a volunteer can act on. */
function explain(error: unknown): string {
  if (error instanceof VmixError) return error.message;
  if ((error as Error).name === "AbortError") return "vMix isn't answering.";
  return "Can't reach vMix. Check vMix is open and Web Controller is switched on (vMix Settings, Web Controller).";
}

async function get(url: string): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (response.status === 401 || response.status === 403) {
      throw new VmixError("vMix is asking for a password. In vMix, open Settings, Web Controller, and tick Allow software on this computer access without login.");
    }
    if (!response.ok) throw new Error(`vMix answered ${response.status}`);
    return await response.text();
  } finally {
    clearTimeout(timer);
  }
}

export function createVmixClient(options: VmixClientOptions): VmixClient {
  let connection: VmixConnection = { connected: false };
  let pollTimer: NodeJS.Timeout | null = null;
  let snapTimer: NodeJS.Timeout | null = null;
  let polling = false;
  let misses = 0;
  // Goes up on every stop, so work still in flight from before it is thrown away.
  let generation = 0;
  let lastXml = "";
  const thumbs = new Map<string, { data: string; at: number }>();
  let snapTurn = 0;
  let snapSeq = 0;
  let lastPriorityAt = 0;

  const setConnection = (next: VmixConnection) => {
    const changed = next.connected !== connection.connected || next.error !== connection.error;
    connection = next;
    if (changed) options.onChange();
  };

  let inFlight: Promise<boolean> = Promise.resolve(false);
  const refresh = async (force = false): Promise<boolean> => {
    if (polling) {
      if (!force) return inFlight;
      // Let the current read finish, then read again so the answer is from after this moment.
      await inFlight;
    }
    polling = true;
    inFlight = read();
    return inFlight;
  };

  const read = async (): Promise<boolean> => {
    const started = generation;
    try {
      const xml = await get(stateUrl(options.getUrl()));
      if (started !== generation) return false;
      if (!/<vmix[\s>]/.test(xml)) throw new VmixError("Something answered at this address, but it isn't vMix. If vMix's Web Controller has a password, take it off or allow this computer without a login.");
      const state = parseVmixXml(xml);
      const changed = xml !== lastXml || !connection.connected;
      lastXml = xml;
      misses = 0;
      connection = { connected: true, state };
      if (changed) options.onChange();
      return true;
    } catch (error) {
      if (started !== generation) return false;
      misses += 1;
      if (misses >= MISSES_BEFORE_LOST || !connection.state) setConnection({ connected: false, state: connection.state, error: explain(error) });
      return false;
    } finally {
      polling = false;
    }
  };

  /** Preview and Live get a fresh picture about once a second; the others take turns. */
  const nextToSnap = (): ArrangedInput | undefined => {
    const state = connection.state;
    if (!state) return undefined;
    const inputs = options.getInputs(state).filter((input) => input.group !== "hidden");
    if (!inputs.length) return undefined;
    const now = Date.now();
    const playing = options.videoPlaying?.() ?? { live: false, preview: false };
    if (now - lastPriorityAt > 1000) {
      const priority = [playing.live ? 0 : state.active, playing.preview ? 0 : state.preview]
        .map((number) => inputs.find((input) => input.number === number))
        .filter((input): input is ArrangedInput => Boolean(input))
        .sort((a, b) => (thumbs.get(a.key)?.at ?? 0) - (thumbs.get(b.key)?.at ?? 0));
      if (priority[0] && now - (thumbs.get(priority[0].key)?.at ?? 0) > 900) {
        if (priority.length === 1 || now - (thumbs.get(priority[1]!.key)?.at ?? 0) <= 900) lastPriorityAt = now;
        return priority[0];
      }
    }
    snapTurn = (snapTurn + 1) % inputs.length;
    return inputs[snapTurn];
  };

  const snapshotOnce = async () => {
    if (!connection.connected || options.canSnapshot?.() === false) return;
    const started = generation;
    const input = nextToSnap();
    if (!input) return;
    const inPane = input.number === connection.state?.active || input.number === connection.state?.preview;
    const path = join(options.snapshotDir, `thumb-${input.number}-${(snapSeq += 1) % 1000}.jpg`);
    try {
      await get(callUrl(options.getUrl(), { Function: "SnapshotInput", Input: input.key, Value: path }));
      await new Promise((resolve) => setTimeout(resolve, SNAPSHOT_SETTLE_MS));
      const data = await options.makeThumb(path, inPane ? PANE_WIDTH : CARD_WIDTH);
      if (data && started === generation) {
        thumbs.set(input.key, { data, at: Date.now() });
        options.onChange();
      }
    } catch {
      // A missed picture is fine; the next turn tries again.
    } finally {
      rmSync(path, { force: true });
    }
  };

  return {
    start() {
      if (pollTimer) return;
      mkdirSync(options.snapshotDir, { recursive: true });
      void refresh();
      pollTimer = setInterval(() => void refresh(), POLL_MS);
      const started = generation;
      const loop = async () => {
        await snapshotOnce();
        if (started === generation) snapTimer = setTimeout(() => void loop(), SNAPSHOT_EVERY_MS);
      };
      snapTimer = setTimeout(() => void loop(), SNAPSHOT_EVERY_MS);
    },
    stop() {
      generation += 1;
      misses = 0;
      if (pollTimer) clearInterval(pollTimer);
      if (snapTimer) clearTimeout(snapTimer);
      pollTimer = null;
      snapTimer = null;
      connection = { connected: false };
      thumbs.clear();
      lastXml = "";
      rmSync(options.snapshotDir, { recursive: true, force: true });
    },
    connection: () => connection,
    async send(calls) {
      for (const call of calls) await get(callUrl(options.getUrl(), call));
      await refresh(true);
    },
    refresh,
    thumb: (key) => thumbs.get(key)?.data ?? null,
    thumbVersions: () => Object.fromEntries([...thumbs].map(([key, value]) => [key, value.at])),
  };
}
