import { mkdtemp, readdir, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { _electron as electron, type ElectronApplication, type Page } from "playwright";
import type { AppState } from "../shared/ipc";

// Linked apps: switch on in Settings, link, follow, press Next, restart, reconnect, remove.

type Message = { live: boolean; currentId: string | null; nextId: string | null; timeLeftMs: number; items: { id: string; title: string }[] };

let app: ElectronApplication;
let control: Page;
let userData = "";
let base = "";
let key = "";
const aborts: AbortController[] = [];

async function open(): Promise<void> {
  app = await electron.launch({
    args: ["."],
    env: { ...process.env, NODE_ENV: "test", SERVICE_TIMER_E2E_FORCE_DUAL: "1", SERVICE_TIMER_E2E_WEB: "1", SERVICE_TIMER_USER_DATA: userData },
  });
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    for (const window of app.windows()) {
      if (!(await window.locator('header:has-text("Service Timer")').count().catch(() => 0))) continue;
      control = window;
      await control.setViewportSize({ width: 1366, height: 720 });
      return;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error("No control window");
}

async function openSection(name: string): Promise<void> {
  await control.getByRole("button", { name: "Settings" }).click();
  await control.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name }).click();
}

async function readBase(): Promise<void> {
  const url = (await control.locator("text=/^http:\\/\\/[0-9.]+:\\d+$/").first().textContent({ timeout: 2_000 }).catch(() => null))?.trim();
  base = `http://127.0.0.1:${url ? new URL(url).port : "4280"}`;
}

const status = (path: string, init?: RequestInit) => fetch(base + path, init).then((response) => response.status, () => 0);
const events = (signal?: AbortSignal) => fetch(`${base}/api/link/events`, { headers: { Authorization: `Bearer ${key}` }, signal });

async function follow() {
  const abort = new AbortController();
  aborts.push(abort);
  const response = await events(abort.signal);
  expect(response.status).toBe(200);
  const client = { last: null as Message | null, unlinked: false, ended: false };
  void (async () => {
    const reader = response.body!.getReader();
    let text = "";
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      text += new TextDecoder().decode(chunk.value);
      const blocks = text.split("\n\n");
      text = blocks.pop()!;
      for (const block of blocks) {
        if (block.startsWith("event: unlinked")) client.unlinked = true;
        else client.last = JSON.parse(block.replace(/^data: /, "")) as Message;
      }
    }
  })().catch(() => undefined).finally(() => { client.ended = true; });
  await expect.poll(() => client.last !== null).toBe(true);
  return client;
}

/** The state most recently sent to the control window. */
const windowState = () => control.evaluate(() => new Promise<AppState>((resolve) => {
  const stop = window.api.onState((state) => { stop(); resolve(state); });
}));

describe("linked apps", () => {
  beforeAll(async () => {
    userData = await mkdtemp(join(tmpdir(), "service-timer-e2e-"));
    await open();
  }, 120_000);

  afterAll(async () => {
    for (const abort of aborts) abort.abort();
    await app?.close();
  });

  it("links an app from Settings, with phone control off", async () => {
    base = "http://127.0.0.1:4280";
    expect(await status("/api/link/events")).toBe(0);
    await openSection("Linked apps");
    await control.getByRole("switch", { name: "Let other apps follow the timer" }).click();
    await control.getByRole("button", { name: "Link an app" }).click();
    const code = (await control.getByLabel("Link code").textContent())!.trim();
    expect(code).toMatch(/^\d{6}$/);
    await readBase();
    expect(await status("/")).toBe(404);
    expect(await status("/api/events")).toBe(404);
    const response = await fetch(`${base}/api/link/pair`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Service-Timer": "1" },
      body: JSON.stringify({ code, app: "Captions", name: "Church PC" }),
    });
    expect(response.status).toBe(200);
    key = ((await response.json()) as { key: string }).key;
    await control.locator('[data-linked-app="Captions"]:has-text("Church PC")').waitFor();
    await control.getByRole("button", { name: "Link an app" }).waitFor();
    await control.keyboard.press("Escape");
  }, 30_000);

  it("follows Next within a second", async () => {
    const client = await follow();
    // From the top, whatever time of day the test runs.
    await control.evaluate(() => window.api.send({ type: "startChoice", mode: "fromTop" }));
    await expect.poll(() => client.last!.currentId, { timeout: 1_000 }).toBe("welcome");
    expect(client.last!.nextId).toBe("worship");
    await control.getByRole("button", { name: /Next item/ }).first().click();
    await expect.poll(() => client.last!.currentId, { timeout: 1_000 }).toBe("worship");
    expect(client.last!.nextId).toBe("announcements");
    expect(client.last!.timeLeftMs).toBeGreaterThan(19 * 60_000);
  }, 30_000);

  it("stays connected as phone control goes on and off, and other settings are saved", async () => {
    const client = await follow();
    await openSection("Phone control");
    await control.getByRole("switch", { name: "Let phones control the timer" }).click();
    await control.getByLabel("Phone PIN").waitFor();
    expect(await status("/")).toBe(200);
    const command = await status("/api/command", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "X-Service-Timer": "1" },
      body: JSON.stringify({ type: "next" }),
    });
    expect(command).toBe(401);
    await control.getByRole("button", { name: "New PIN" }).click();
    await control.getByRole("switch", { name: "Let phones control the timer" }).click();
    await expect.poll(() => status("/")).toBe(404);
    expect(client.ended).toBe(false);
    expect(client.last!.currentId).toBe("worship");
    await control.keyboard.press("Escape");
  }, 30_000);

  it("keeps the key out of the app's files and windows", async () => {
    const saved = JSON.parse(await readFile(join(userData, "linked-apps.json"), "utf8")) as { apps: { keyHash: string }[] };
    expect(saved.apps).toHaveLength(1);
    const state = JSON.stringify(await windowState());
    expect(state).toContain("Captions");
    expect(state).not.toContain(key);
    expect(state).not.toContain(saved.apps[0]!.keyHash);
    for (const name of await readdir(userData)) {
      if (name.endsWith(".json")) expect(await readFile(join(userData, name), "utf8"), name).not.toContain(key);
    }
  });

  it("reconnects after a restart with no code, until it is removed", async () => {
    await app.close();
    await open();
    await openSection("Linked apps");
    await control.locator('[data-linked-app="Captions"]').waitFor();
    await control.getByRole("button", { name: "Link an app" }).waitFor();
    await readBase();
    const client = await follow();
    const row = control.locator('[data-linked-app="Captions"]');
    await row.getByText(/· connected$/).waitFor();
    if (process.env.LINKS_SCREENSHOT) await control.screenshot({ path: process.env.LINKS_SCREENSHOT });
    await row.getByRole("button", { name: "Remove Captions on Church PC" }).click();
    await row.getByRole("button", { name: "Remove", exact: true }).click();
    await expect.poll(() => client.ended && client.unlinked, { timeout: 2_000 }).toBe(true);
    await row.waitFor({ state: "detached" });
    expect((await events()).status).toBe(401);
    await control.getByRole("switch", { name: "Let other apps follow the timer" }).click();
    await expect.poll(() => status("/api/link/events")).toBe(0);
  }, 90_000);
});
