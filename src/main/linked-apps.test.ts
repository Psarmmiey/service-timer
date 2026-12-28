import { connect } from "node:net";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createIdleState, reduce, type Command, type Plan, type RunState } from "../engine";
import { planStartMs } from "../engine/schedule";
import { CODE_LIFETIME_MS, createLinkedApps, linkSnapshot, type LinkedApps, type LinkedAppsFile, type LinkSnapshot } from "./linked-apps";
import { createWebControl, type WebControl } from "./web-control";

const plan: Plan = {
  id: "sunday",
  name: "Sunday service",
  startTime: "09:45",
  days: [0],
  autoStart: false,
  updatedAt: "2026-12-27T00:00:00.000Z",
  kind: "recurring",
  items: [
    { id: "a", title: "Welcome", minutes: 5, note: "secret note" },
    { id: "b", title: "Worship", minutes: 20 },
    { id: "c", title: "Offering", minutes: 10 },
    { id: "d", title: "Sermon", minutes: 45 },
  ],
};
const startMs = planStartMs(plan, "2026-12-27");

type Message = LinkSnapshot & { protocol: number; timerId: string };

let web: WebControl;
let links: LinkedApps;
let base: string;
let now: number;
let state: RunState;
let currentPlan: Plan;
let phonesOn: boolean;
let linksOn: boolean;
let file: LinkedAppsFile | null;
let failSave: boolean;
let phoneCommands: number;
let aborts: AbortController[];

const makeLinks = () => createLinkedApps({
  isOn: () => linksOn,
  getSnapshot: () => linkSnapshot(state, currentPlan, now),
  save: (next) => {
    if (failSave) throw new Error("disk full");
    file = JSON.parse(JSON.stringify(next)) as LinkedAppsFile;
  },
  now: () => now,
});

const serve = async () => {
  web = createWebControl({
    getSnapshot: () => ({ phone: true }),
    onCommand: () => { phoneCommands += 1; return true; },
    getPin: () => "4821",
    phonesOn: () => phonesOn,
    handleLink: (...args) => links.handle(...args),
  });
  base = `http://127.0.0.1:${await web.start(0, "127.0.0.1")}`;
};

beforeEach(async () => {
  now = startMs;
  currentPlan = plan;
  state = createIdleState(plan, "2026-12-27");
  phonesOn = true;
  linksOn = true;
  file = null;
  failSave = false;
  phoneCommands = 0;
  aborts = [];
  links = makeLinks();
  await serve();
});

afterEach(async () => {
  links.disconnectAll();
  for (const abort of aborts) abort.abort();
  await web.stop();
});

const run = (command: Command) => {
  state = reduce(state, command, now, currentPlan);
  links.publish();
};

const post = (path: string, body: unknown, headers: Record<string, string> = { "X-Service-Timer": "1" }) =>
  fetch(base + path, { method: "POST", headers: { "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });

const pair = (code: unknown, app: unknown = "Hallel", name: unknown = "Church PC") => post("/api/link/pair", { code, app, name });
const otherThan = (code: string) => (code === "000000" ? "111111" : "000000");

async function link(app?: string): Promise<string> {
  links.newCode();
  const response = await pair(links.status().code, app);
  expect(response.status).toBe(200);
  return ((await response.json()) as { key: string }).key;
}

const events = (key: string, signal?: AbortSignal) => fetch(`${base}/api/link/events`, { headers: { Authorization: `Bearer ${key}` }, signal });

async function follow(key: string) {
  const abort = new AbortController();
  aborts.push(abort);
  const response = await events(key, abort.signal);
  expect(response.status).toBe(200);
  const reader = response.body!.getReader();
  let text = "";
  const messages: Message[] = [];
  const done = (async () => {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      text += new TextDecoder().decode(chunk.value);
      for (let end = text.indexOf("\n\n"); end >= 0; end = text.indexOf("\n\n")) {
        const block = text.slice(0, end);
        text = text.slice(end + 2);
        if (block.startsWith("event: unlinked")) return "unlinked";
        messages.push(JSON.parse(block.replace(/^data: /, "")) as Message);
      }
    }
    return "closed";
  })().catch(() => "dropped");
  const until = (check: (message: Message) => boolean) =>
    expect.poll(() => messages.some((message) => check(message)), { timeout: 900, interval: 10 }).toBe(true);
  await until(() => true);
  return { response, messages, last: () => messages.at(-1)!, until, done, abort };
}

async function login(): Promise<string> {
  const response = await post("/api/login", { pin: "4821", name: "Tolu" });
  return response.headers.get("set-cookie")!.split(";")[0]!;
}

describe("linking", () => {
  it("swaps a code for a key once, and keeps only the key's hash", async () => {
    links.newCode();
    const code = links.status().code!;
    expect(code).toMatch(/^\d{6}$/);
    const response = await pair(code, "  Hallel\u0007 ", "x".repeat(60));
    const body = (await response.json()) as { key: string; timerId: string; protocol: number };
    expect(body).toEqual({ key: expect.stringMatching(/^[0-9a-f]{64}$/), timerId: file!.timerId, protocol: 1 });
    expect(links.status().code).toBeUndefined();
    expect((await pair(code)).status).toBe(401);
    expect(JSON.stringify(file)).not.toContain(body.key);
    expect(file!.apps[0]).toMatchObject({ app: "Hallel", name: "x".repeat(40), address: "127.0.0.1" });
    const shown = JSON.stringify(links.status());
    expect(shown).not.toContain(body.key);
    expect(shown).not.toContain(file!.apps[0]!.keyHash);
  });

  it("stops a code after ten minutes", async () => {
    links.newCode();
    const code = links.status().code!;
    now += CODE_LIFETIME_MS - 1;
    expect(links.status().code).toBe(code);
    now += 1;
    expect(links.status().code).toBeUndefined();
    expect((await pair(code)).status).toBe(401);
  });

  it("allows five wrong tries a minute, even sent all at once, and ten for each code", async () => {
    links.newCode();
    const code = links.status().code!;
    const tries = await Promise.all(Array.from({ length: 8 }, () => pair(otherThan(code))));
    expect(tries.map((response) => response.status).sort()).toEqual([401, 401, 401, 401, 401, 429, 429, 429]);
    expect((await pair(code)).status).toBe(429);
    now += 60_000;
    for (let index = 0; index < 4; index += 1) await pair(otherThan(code));
    expect(links.status().code).toBe(code);
    await pair(otherThan(code));
    expect(links.status().code).toBeUndefined();
    now += 60_000;
    expect((await pair(code)).status).toBe(401);
  });

  it("needs the header, an app and a name, without using up the code", async () => {
    links.newCode();
    const code = links.status().code!;
    expect((await post("/api/link/pair", { code, app: "Hallel", name: "PC" }, {})).status).toBe(403);
    expect((await pair(code, " ")).status).toBe(400);
    expect((await pair(code, "Hallel", 5)).status).toBe(400);
    expect((await pair(code)).status).toBe(200);
  });

  it("links up to eight apps", async () => {
    for (let index = 0; index < 8; index += 1) await link("Same name");
    links.newCode();
    const code = links.status().code;
    expect((await pair(code)).status).toBe(409);
    links.remove(links.status().apps[0]!.id);
    expect((await pair(code)).status).toBe(200);
  });

  it("gives out no key when the list can't be saved", async () => {
    links.newCode();
    const code = links.status().code;
    failSave = true;
    expect((await pair(code)).status).toBe(500);
    expect(links.status().apps).toHaveLength(0);
    failSave = false;
    expect((await pair(code)).status).toBe(200);
  });

  it("carries on with the same key and timer id after a restart", async () => {
    const key = await link();
    const { timerId } = file!;
    await web.stop();
    links = makeLinks();
    links.load(JSON.parse(JSON.stringify(file)));
    await serve();
    expect((await follow(key)).last().timerId).toBe(timerId);
  });

  it("ignores a damaged list", () => {
    for (const bad of [null, "x", [], { timerId: 4, apps: {} }, { apps: [null, { id: "a", keyHash: "short" }] }]) {
      links.load(bad);
      expect(links.status().apps).toEqual([]);
    }
  });
});

describe("following", () => {
  it("sends the whole state on connecting, and nothing private", async () => {
    const client = await follow(await link());
    expect(client.response.headers.get("access-control-allow-origin")).toBeNull();
    expect(client.last()).toEqual({
      protocol: 1,
      timerId: file!.timerId,
      now,
      run: { planId: "sunday", planName: "Sunday service", date: "2026-12-27" },
      status: "idle",
      paused: false,
      live: false,
      timeLeftMs: 0,
      currentId: null,
      nextId: null,
      items: plan.items.map(({ id, title, minutes }) => ({ id, title, minutes, status: "upcoming", skipped: false })),
    });
  });

  it("follows Next, added time, pause, resume, skip, reorder, rename and the finish", async () => {
    const client = await follow(await link());
    run({ type: "start" });
    await client.until((m) => m.status === "running" && m.currentId === "a" && m.nextId === "b" && m.timeLeftMs === 5 * 60_000);
    run({ type: "next" });
    await client.until((m) => m.currentId === "b" && m.nextId === "c" && m.timeLeftMs === 20 * 60_000);
    now += 60_000;
    run({ type: "adjust", ms: 60_000 });
    await client.until((m) => m.currentId === "b" && m.now === now && m.timeLeftMs === 20 * 60_000);
    run({ type: "pause" });
    await client.until((m) => m.status === "paused" && m.paused);
    now += 30_000;
    run({ type: "resume" });
    await client.until((m) => m.status === "running" && m.now === now && m.timeLeftMs === 20 * 60_000);
    run({ type: "skipUpcoming", index: 2 });
    await client.until((m) => m.nextId === "d" && m.items[2]!.skipped);
    run({ type: "unskipUpcoming", index: 2 });
    run({ type: "moveUp", index: 3 });
    await client.until((m) => m.nextId === "d" && m.items.map((item) => item.id).join("") === "abdc");
    const renamed = { ...plan, items: plan.items.map((item) => (item.id === "d" ? { ...item, title: "The Word" } : item)) };
    state = reduce(state, { type: "editPlan", plan: renamed }, now, currentPlan);
    currentPlan = renamed;
    links.publish();
    await client.until((m) => m.nextId === "d" && m.items[2]!.title === "The Word");
    run({ type: "stop" });
    await client.until((m) => m.status === "finished" && !m.live && m.currentId === null && m.nextId === null && m.timeLeftMs === 0);
  });

  it("goes below zero in an overrun and holds still while paused", () => {
    state = reduce(state, { type: "start" }, now, plan);
    now += 6 * 60_000;
    expect(linkSnapshot(state, plan, now)).toMatchObject({ status: "overrun", paused: false, timeLeftMs: -60_000 });
    state = reduce(state, { type: "pause" }, now, plan);
    now += 5_000;
    expect(linkSnapshot(state, plan, now)).toMatchObject({ status: "overrun", paused: true, timeLeftMs: -60_000 });
  });

  it("marks an item as skipped whenever Next would pass over it", () => {
    for (const command of [{ type: "start" }, { type: "next" }, { type: "previous" }, { type: "skipUpcoming", index: 1 }] as Command[]) state = reduce(state, command, now, plan);
    const snapshot = linkSnapshot(state, plan, now);
    expect(snapshot.nextId).toBe("c");
    expect(snapshot.items[1]!.skipped).toBe(true);
  });

  it("sends each change in a quick burst, and nothing when only time has passed", async () => {
    const client = await follow(await link());
    run({ type: "start" });
    await client.until((m) => m.currentId === "a");
    const before = client.messages.length;
    for (let index = 0; index < 5; index += 1) {
      now += 250;
      links.publish();
    }
    run({ type: "next" });
    run({ type: "next" });
    await client.until((m) => m.currentId === "c");
    expect(client.messages.slice(before).map((m) => m.currentId)).toEqual(["b", "c"]);
  });

  it("says something at least every five seconds", async () => {
    const client = await follow(await link());
    const before = client.messages.length;
    await expect.poll(() => client.messages.length, { timeout: 4_900 }).toBeGreaterThan(before);
  }, 10_000);

  it("never waits for an app that has stopped reading, and catches it up later", async () => {
    currentPlan = { ...plan, items: [...plan.items, { id: "long", title: "x".repeat(400_000), minutes: 1 }] };
    const slowKey = await link("Slow");
    const quick = await follow(await link("Quick"));
    const { hostname, port } = new URL(base);
    const socket = connect(Number(port), hostname);
    let received = "";
    let bytes = 0;
    socket.on("data", (chunk) => { bytes += chunk.length; received = (received + chunk.toString()).slice(-1_000_000); });
    socket.write(`GET /api/link/events HTTP/1.1\r\nHost: x\r\nAuthorization: Bearer ${slowKey}\r\n\r\n`);
    await expect.poll(() => bytes, { timeout: 2_000 }).toBeGreaterThan(400_000);
    socket.pause();
    run({ type: "start" });
    for (let index = 0; index < 60; index += 1) {
      run({ type: "adjust", ms: 1_000 });
      await new Promise((resolve) => setImmediate(resolve));
    }
    run({ type: "next" });
    await quick.until((m) => m.currentId === "b");
    socket.resume();
    await expect.poll(() => received.includes('"currentId":"b"'), { timeout: 2_000 }).toBe(true);
    // Far less than the 60 updates of 400 kB it would otherwise have been queued.
    expect(bytes).toBeLessThan(15_000_000);
    socket.destroy();
  });
});

describe("staying read-only and separate", () => {
  it("gives a link key no use on phone endpoints, nor a phone sign-in here", async () => {
    const key = await link();
    const bearer = { Authorization: `Bearer ${key}`, "X-Service-Timer": "1" };
    expect((await post("/api/command", { type: "next" }, bearer)).status).toBe(401);
    expect((await post("/api/command", { type: "next" }, { ...bearer, Cookie: `st_session=${key}` })).status).toBe(401);
    expect((await fetch(`${base}/api/events`, { headers: bearer })).status).toBe(401);
    expect(phoneCommands).toBe(0);
    const cookie = await login();
    expect((await fetch(`${base}/api/link/events`, { headers: { Cookie: cookie } })).status).toBe(401);
    expect((await events(cookie.split("=")[1]!)).status).toBe(401);
    expect((await events("0".repeat(64))).status).toBe(401);
    expect((await post("/api/link/command", { type: "next" }, bearer)).status).toBe(404);
  });

  it("answers 404 to phones when only linked apps is on", async () => {
    const cookie = await login();
    phonesOn = false;
    web.endPhones();
    for (const path of ["/", "/index.html", "/api/session", "/api/events"]) {
      expect((await fetch(base + path, { headers: { Cookie: cookie } })).status, path).toBe(404);
    }
    for (const path of ["/api/login", "/api/command", "/api/logout"]) expect((await post(path, { pin: "4821", name: "Tolu" })).status, path).toBe(404);
    await link();
    phonesOn = true;
    expect((await post("/api/command", { type: "next" }, { Cookie: cookie, "X-Service-Timer": "1" })).status).toBe(401);
  });

  it("switches linked apps off without touching phones, and keeps the list", async () => {
    const key = await link();
    const client = await follow(key);
    const cookie = await login();
    links.newCode();
    linksOn = false;
    links.disconnectAll();
    expect(await client.done).toBe("closed");
    expect(links.status().code).toBeUndefined();
    expect((await events(key)).status).toBe(404);
    expect((await pair("123456")).status).toBe(404);
    expect((await post("/api/command", { type: "next" }, { Cookie: cookie, "X-Service-Timer": "1" })).status).toBe(204);
    linksOn = true;
    await follow(key);
  });

  it("keeps linked apps connected through a new PIN and phone control going off", async () => {
    const client = await follow(await link());
    await login();
    web.signOutAll();
    phonesOn = false;
    web.endPhones();
    expect(web.phones()).toHaveLength(0);
    run({ type: "start" });
    await client.until((m) => m.currentId === "a");
  });

  it("removes one app at once and leaves the others and phones alone", async () => {
    const first = await link("Same name");
    const second = await link("Same name");
    const [one, two] = [await follow(first), await follow(second)];
    const cookie = await login();
    expect(links.remove(links.status().apps[0]!.id)).toBe(true);
    expect(await one.done).toBe("unlinked");
    expect((await events(first)).status).toBe(401);
    expect(file!.apps).toHaveLength(1);
    run({ type: "start" });
    await two.until((m) => m.currentId === "a");
    expect((await post("/api/command", { type: "next" }, { Cookie: cookie, "X-Service-Timer": "1" })).status).toBe(204);
    expect(links.remove("nope")).toBe(false);
  });

  it("shows whether each app is connected, and when it was last seen", async () => {
    const client = await follow(await link());
    expect(links.status().apps[0]!.connected).toBe(true);
    now += 120_000;
    client.abort.abort();
    await expect.poll(() => links.status().apps[0]!.connected).toBe(false);
    expect(links.status().apps[0]!.lastSeenAt).toBe(now);
    expect(file!.apps[0]!.lastSeenAt).toBe(now);
  });
});
