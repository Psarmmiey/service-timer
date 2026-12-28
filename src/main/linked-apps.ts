import { createHash, randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { derive, isLive, type DerivedView, type Plan, type RunState } from "../engine";
import type { LinkedAppInfo } from "../shared/ipc";
import { cleanName, readJson, send } from "./web-control";

/**
 * Linked apps: other programs on the network can follow the running order and the time left.
 * They link once with a six-digit code, then use their own key. Nothing here can change the
 * timer, and a phone sign-in is worth nothing here, nor a link key anywhere else.
 */
export const LINK_PROTOCOL = 1;
export const LINK_PATH = "/api/link/";
export const MAX_LINKED_APPS = 8;
export const CODE_LIFETIME_MS = 10 * 60_000;
const WRONG_TRIES_PER_MINUTE = 5;
const WRONG_TRIES_PER_CODE = 10;
/** An app is told something at least every 5 seconds; this leaves room for a busy moment. */
const HEARTBEAT_MS = 3_000;
/** An app that has read nothing for this long is cut off, so it can connect afresh. */
const STALLED_MS = 15_000;
const LAST_SEEN_SAVE_MS = 60_000;
/** Enough for an app to reconnect before its old connection is noticed as gone. */
const STREAMS_PER_APP = 4;

/** What a linked app is told, before the protocol and timer id are added. */
export type LinkSnapshot = {
  now: number;
  run: { planId: string; planName: string; date: string };
  status: DerivedView["status"];
  paused: boolean;
  live: boolean;
  timeLeftMs: number;
  currentId: string | null;
  nextId: string | null;
  items: { id: string; title: string; minutes: number; status: "done" | "current" | "upcoming"; skipped: boolean }[];
};

/** Fields are named one by one, so notes and stage messages can't slip in. */
export function linkSnapshot(state: RunState, plan: Plan, now: number): LinkSnapshot {
  const view = derive(state, plan, now);
  const live = isLive(state);
  return {
    now,
    run: { planId: plan.id, planName: plan.name, date: state.runDate },
    status: view.status,
    paused: view.paused,
    live,
    timeLeftMs: live ? Math.round(view.timeLeftMs) : 0,
    // Before the start, derive already names a current and next item, but Next does nothing then.
    currentId: live ? view.current?.id ?? null : null,
    nextId: live ? view.next?.id ?? null : null,
    items: view.scheduleRows.map((row) => ({
      id: row.item.id,
      title: row.item.title,
      minutes: row.item.minutes,
      status: row.status,
      // An item that ran, was gone back from and then skipped is one that Next passes over.
      skipped: row.skipped || (row.status === "upcoming" && state.skipped.includes(row.item.id)),
    })),
  };
}

type StoredApp = {
  id: string;
  app: string;
  name: string;
  address: string;
  /** SHA-256 of the key, in hex. The key itself is never kept. */
  keyHash: string;
  linkedAt: number;
  lastSeenAt: number;
};

export type LinkedAppsFile = { timerId: string; apps: StoredApp[] };

export type LinkedAppsOptions = {
  isOn: () => boolean;
  getSnapshot: () => LinkSnapshot;
  /** Write linked-apps.json. Throws if it can't. */
  save: (file: LinkedAppsFile) => void;
  /** Called when the list, the code or a connection changes. */
  onChange?: () => void;
  now?: () => number;
};

export type LinkedApps = {
  load: (file: unknown) => void;
  handle: (request: IncomingMessage, response: ServerResponse, path: string) => Promise<void>;
  /** Send the latest state if it has changed. Cheap to call often. */
  publish: () => void;
  newCode: () => void;
  cancelCode: () => void;
  /** Unlink one app and close its connections. Returns false if it wasn't found. */
  remove: (id: string) => boolean;
  /** Close every connection and cancel the code, but keep the list. */
  disconnectAll: () => void;
  status: () => { code?: string; codeExpiresAt?: number; apps: LinkedAppInfo[] };
};

type Stream = { appId: string; response: ServerResponse; waitingSince: number | null };

const sha256 = (value: string) => createHash("sha256").update(value).digest();

function isStoredApp(value: unknown): value is StoredApp {
  if (typeof value !== "object" || value === null) return false;
  const app = value as Record<string, unknown>;
  return [app.id, app.app, app.name, app.address].every((text) => typeof text === "string")
    && typeof app.keyHash === "string" && /^[0-9a-f]{64}$/.test(app.keyHash)
    && [app.linkedAt, app.lastSeenAt].every((time) => typeof time === "number" && Number.isFinite(time));
}

/** The same until something other than the passing of time changes. */
function changeKey({ now, timeLeftMs, ...rest }: LinkSnapshot): string {
  return JSON.stringify([rest, rest.live && !rest.paused ? now + timeLeftMs : timeLeftMs]);
}

export function createLinkedApps(options: LinkedAppsOptions): LinkedApps {
  const clock = options.now ?? Date.now;
  const streams = new Set<Stream>();
  const attempts = new Map<string, { count: number; resetAt: number }>();
  let timerId = randomBytes(16).toString("hex");
  let apps: StoredApp[] = [];
  let code: { value: string; expiresAt: number; wrongTries: number } | null = null;
  let heartbeat: NodeJS.Timeout | null = null;
  let lastKey = "";
  let lastSeenSavedAt = 0;

  const changed = () => options.onChange?.();
  const activeCode = () => (code && clock() < code.expiresAt ? code : null);
  const message = (snapshot: LinkSnapshot) =>
    `data: ${JSON.stringify({ protocol: LINK_PROTOCOL, timerId, ...snapshot })}\n\n`;

  const drop = (stream: Stream) => {
    if (!streams.delete(stream)) return;
    if (!streams.size && heartbeat) {
      clearInterval(heartbeat);
      heartbeat = null;
    }
  };

  const close = (stream: Stream, lastWords?: string) => {
    drop(stream);
    stream.response.end(lastWords);
    // An app that has stopped reading would otherwise hold its connection open.
    const { socket } = stream.response;
    if (socket) setTimeout(() => socket.destroy(), 1_000).unref();
  };

  /**
   * Each message is the whole state, so an app that reads slowly gets the latest one when it
   * catches up instead of a growing queue.
   */
  const write = (stream: Stream, payload: string) => {
    if (stream.waitingSince !== null) return;
    if (!stream.response.write(payload)) stream.waitingSince = performance.now();
  };

  const seen = (ids: Set<string>) => {
    const now = clock();
    for (const app of apps) if (ids.has(app.id)) app.lastSeenAt = now;
    if (Math.abs(now - lastSeenSavedAt) < LAST_SEEN_SAVE_MS) return;
    lastSeenSavedAt = now;
    try {
      options.save({ timerId, apps });
    } catch (error) {
      console.error("Could not save when linked apps were last seen", error);
    }
  };

  const beat = () => {
    const now = performance.now();
    for (const stream of [...streams]) {
      if (stream.waitingSince === null || now - stream.waitingSince < STALLED_MS) continue;
      stream.response.destroy();
      drop(stream);
      changed();
    }
    if (!streams.size) return;
    const payload = message(options.getSnapshot());
    for (const stream of streams) write(stream, payload);
    seen(new Set([...streams].map((stream) => stream.appId)));
  };

  const pair = async (request: IncomingMessage, response: ServerResponse) => {
    const body = await readJson(request);
    // Nothing below waits, so tries sent at the same moment are still counted one by one.
    if (!options.isOn()) {
      send(response, 404, { error: "Not found" });
      return;
    }
    const now = clock();
    const address = (request.socket.remoteAddress ?? "unknown").replace(/^::ffff:/, "");
    for (const [key, record] of attempts) if (record.resetAt <= now) attempts.delete(key);
    const tries = attempts.get(address) ?? { count: 0, resetAt: now + 60_000 };
    if (tries.count >= WRONG_TRIES_PER_MINUTE) {
      send(response, 429, { error: "Too many tries. Wait a minute and try again." });
      return;
    }
    const active = activeCode();
    const given = body?.code;
    if (!active || typeof given !== "string" || !/^\d{6}$/.test(given) || !timingSafeEqual(Buffer.from(given), Buffer.from(active.value))) {
      attempts.set(address, { ...tries, count: tries.count + 1 });
      if (active && ++active.wrongTries >= WRONG_TRIES_PER_CODE) {
        code = null;
        changed();
      }
      send(response, 401, { error: "That code isn't right, or it has run out." });
      return;
    }
    const app = cleanName(body?.app);
    const name = cleanName(body?.name);
    if (!app || !name) {
      send(response, 400, { error: "Send the app's name and this computer's name." });
      return;
    }
    if (apps.length >= MAX_LINKED_APPS) {
      send(response, 409, { error: "Eight apps are already linked. Remove one in Settings on the timer laptop." });
      return;
    }
    const key = randomBytes(32).toString("hex");
    const linked: StoredApp = {
      id: randomBytes(6).toString("hex"),
      app,
      name,
      address,
      keyHash: sha256(key).toString("hex"),
      linkedAt: now,
      lastSeenAt: now,
    };
    // Saved first: if this throws, the code still works and no key has been given out.
    options.save({ timerId, apps: [...apps, linked] });
    apps = [...apps, linked];
    code = null;
    attempts.delete(address);
    changed();
    send(response, 200, { key, timerId, protocol: LINK_PROTOCOL });
  };

  const appFor = (request: IncomingMessage): StoredApp | undefined => {
    const key = /^Bearer ([0-9a-f]{64})$/i.exec(request.headers.authorization ?? "")?.[1];
    if (!key) return undefined;
    const hash = sha256(key);
    return apps.find((app) => timingSafeEqual(Buffer.from(app.keyHash, "hex"), hash));
  };

  const follow = (request: IncomingMessage, response: ServerResponse) => {
    const app = appFor(request);
    if (!app) {
      send(response, 401, { error: "This app isn't linked. Link it again from Settings on the timer laptop." });
      return;
    }
    const stream: Stream = { appId: app.id, response, waitingSince: null };
    response.on("error", () => drop(stream));
    response.on("close", () => {
      if (!streams.has(stream)) return;
      drop(stream);
      seen(new Set([app.id]));
      changed();
    });
    response.on("drain", () => {
      stream.waitingSince = null;
      if (streams.has(stream)) write(stream, message(options.getSnapshot()));
    });
    // Closing the connection with the response is what tells the app that it has ended.
    response.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-store", Connection: "close" });
    request.socket.setNoDelay(true);
    request.socket.setKeepAlive(true, 10_000);
    const older = [...streams].filter((other) => other.appId === app.id);
    if (older.length >= STREAMS_PER_APP) close(older[0]!);
    streams.add(stream);
    write(stream, message(options.getSnapshot()));
    heartbeat ??= setInterval(beat, HEARTBEAT_MS);
    app.address = (request.socket.remoteAddress ?? app.address).replace(/^::ffff:/, "");
    seen(new Set([app.id]));
    changed();
  };

  return {
    load: (file) => {
      const saved = (typeof file === "object" && file !== null ? file : {}) as Record<string, unknown>;
      if (typeof saved.timerId === "string" && saved.timerId) timerId = saved.timerId;
      apps = Array.isArray(saved.apps) ? saved.apps.filter(isStoredApp).slice(0, MAX_LINKED_APPS) : [];
    },
    handle: async (request, response, path) => {
      if (options.isOn() && request.method === "GET" && path === `${LINK_PATH}events`) {
        follow(request, response);
      } else if (options.isOn() && request.method === "POST" && path === `${LINK_PATH}pair`) {
        if (request.headers["x-service-timer"] !== "1") send(response, 403, { error: "Missing header" });
        else await pair(request, response);
      } else {
        send(response, 404, { error: "Not found" });
      }
    },
    publish: () => {
      if (!streams.size) return;
      const snapshot = options.getSnapshot();
      const key = changeKey(snapshot);
      if (key === lastKey) return;
      lastKey = key;
      const payload = message(snapshot);
      for (const stream of streams) write(stream, payload);
    },
    newCode: () => {
      if (!options.isOn()) return;
      code = { value: String(randomInt(1_000_000)).padStart(6, "0"), expiresAt: clock() + CODE_LIFETIME_MS, wrongTries: 0 };
      changed();
    },
    cancelCode: () => {
      code = null;
      changed();
    },
    remove: (id) => {
      if (!apps.some((app) => app.id === id)) return false;
      const left = apps.filter((app) => app.id !== id);
      // Removed for now even if the file can't be written, so the key stops working at once.
      apps = left;
      for (const stream of [...streams]) if (stream.appId === id) close(stream, "event: unlinked\ndata: {}\n\n");
      changed();
      options.save({ timerId, apps: left });
      return true;
    },
    disconnectAll: () => {
      code = null;
      if (streams.size) seen(new Set([...streams].map((stream) => stream.appId)));
      for (const stream of [...streams]) close(stream);
      changed();
    },
    status: () => {
      const connected = new Set([...streams].map((stream) => stream.appId));
      const active = activeCode();
      return {
        code: active?.value,
        codeExpiresAt: active?.expiresAt,
        // Named one by one, so the key's hash never reaches a window.
        apps: apps.map(({ id, app, name, address, linkedAt, lastSeenAt }) => ({ id, app, name, address, linkedAt, lastSeenAt, connected: connected.has(id) })),
      };
    },
  };
}
