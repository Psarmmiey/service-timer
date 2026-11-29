import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { callUrl, parseVmixXml, stateUrl, type ArrangedInput, type VmixCall, type VmixState } from "../shared/vmix";

const POLL_MS = 500;
const REQUEST_TIMEOUT_MS = 1500;
/** One snapshot every this often, shared out between inputs. */
const SNAPSHOT_EVERY_MS = 350;
/** Time for vMix to finish writing a snapshot file before we read it. */
const SNAPSHOT_SETTLE_MS = 450;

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
  /** Read a snapshot file and return a small JPEG data URL, or null if it isn't ready. */
  makeThumb: (path: string) => Promise<string | null>;
};

export type VmixClient = {
  start: () => void;
  stop: () => void;
  connection: () => VmixConnection;
  send: (calls: VmixCall[]) => Promise<void>;
  /** Read vMix's state now. force: wait for a fresh read even if one is already in flight. */
  refresh: (force?: boolean) => Promise<void>;
  thumb: (key: string) => string | null;
  /** key → when its picture last changed, so the window knows to fetch it again. */
  thumbVersions: () => Record<string, number>;
};

async function get(url: string): Promise<string> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const response = await fetch(url, { signal: controller.signal });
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

  let inFlight: Promise<void> | null = null;
  const refresh = async (force = false): Promise<void> => {
    if (polling) {
      if (!force) return;
      // Let the current read finish, then read again so the answer is from after this moment.
      await inFlight;
    }
    polling = true;
    inFlight = read();
    await inFlight;
  };

  const read = async () => {
    try {
      const xml = await get(stateUrl(options.getUrl()));
      const state = parseVmixXml(xml);
      const changed = xml !== lastXml;
      lastXml = xml;
      connection = { connected: true, state };
      if (changed) options.onChange();
    } catch (error) {
      lastXml = "";
      setConnection({
        connected: false,
        error: (error as Error).name === "AbortError"
          ? "vMix isn't answering."
          : "Can't reach vMix. Check vMix is open and Web Controller is switched on (vMix Settings, Web Controller).",
      });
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
    if (!connection.connected) return;
    const input = nextToSnap();
    if (!input) return;
    const path = join(options.snapshotDir, `thumb-${input.number}-${(snapSeq += 1) % 1000}.jpg`);
    try {
      await get(callUrl(options.getUrl(), { Function: "SnapshotInput", Input: input.key, Value: path }));
      await new Promise((resolve) => setTimeout(resolve, SNAPSHOT_SETTLE_MS));
      const data = await options.makeThumb(path);
      if (data) {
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
      const loop = async () => {
        await snapshotOnce();
        if (pollTimer) snapTimer = setTimeout(() => void loop(), SNAPSHOT_EVERY_MS);
      };
      snapTimer = setTimeout(() => void loop(), SNAPSHOT_EVERY_MS);
    },
    stop() {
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
      await refresh();
    },
    refresh,
    thumb: (key) => thumbs.get(key)?.data ?? null,
    thumbVersions: () => Object.fromEntries([...thumbs].map(([key, value]) => [key, value.at])),
  };
}
