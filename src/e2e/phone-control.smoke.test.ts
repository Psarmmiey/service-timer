import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { _electron as electron, type ElectronApplication, type Page } from "playwright";

// FR-22: turn phone control on in Settings, then drive the timer as a phone would.

let app: ElectronApplication;
let control: Page;
let base = "";
let cookie = "";
let phonePin = "";

async function findWindow(selector: string): Promise<Page> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    for (const window of app.windows()) {
      if (await window.locator(selector).count().catch(() => 0)) return window;
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error(`No window with ${selector}`);
}

const post = (path: string, body: unknown, withCookie = true) =>
  fetch(base + path, {
    method: "POST",
    headers: { "Content-Type": "application/json", "X-Service-Timer": "1", ...(withCookie && cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(body),
  });

describe("phone control", () => {
  beforeAll(async () => {
    app = await electron.launch({
      args: ["."],
      env: {
        ...process.env,
        NODE_ENV: "test",
        SERVICE_TIMER_E2E_FORCE_DUAL: "1",
        SERVICE_TIMER_E2E_WEB: "1",
        SERVICE_TIMER_USER_DATA: await mkdtemp(join(tmpdir(), "service-timer-e2e-")),
      },
    });
    control = await findWindow('header:has-text("Service Timer")');
    await control.setViewportSize({ width: 1366, height: 720 });
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it("shows an address and PIN once switched on in Settings", async () => {
    await control.getByRole("button", { name: "Settings" }).click();
    await control.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Phone control" }).click();
    await control.getByRole("switch", { name: "Let phones control the timer" }).click();
    const pinElement = control.getByLabel("Phone PIN");
    await pinElement.waitFor({ timeout: 10_000 });
    const pin = (await pinElement.textContent())!.trim();
    phonePin = pin;
    expect(pin).toMatch(/^\d{4}$/);
    const url = (await control.locator("text=/^http:\\/\\/[0-9.]+:\\d+$/").first().textContent().catch(() => null))?.trim();
    const port = url ? new URL(url).port : "4280";
    base = `http://127.0.0.1:${port}`;

    expect((await post("/api/login", { pin: pin === "0000" ? "1111" : "0000", name: "Tester" })).status).toBe(401);
    const login = await post("/api/login", { pin, name: "Tester" });
    expect(login.status).toBe(200);
    cookie = login.headers.get("set-cookie")!.split(";")[0]!;
    await control.keyboard.press("Escape");
  }, 30_000);

  it("drives the timer from a phone and shows the phone as connected", async () => {
    const abort = new AbortController();
    const events = await fetch(base + "/api/events", { headers: { Cookie: cookie }, signal: abort.signal });
    const first = new TextDecoder().decode((await events.body!.getReader().read()).value);
    expect(first).toContain('"planName"');
    await control.getByText("1 phone").waitFor({ timeout: 5_000 });

    // Start (from the top if the default plan's time has passed), then Next from the "phone".
    const start = await post("/api/command", { type: "startChoice", mode: "fromTop" });
    expect(start.status).toBe(204);
    await control.getByRole("button", { name: "Pause", exact: true }).waitFor();
    expect((await post("/api/command", { type: "next" })).status).toBe(204);
    await control.locator("aside").getByText("Praise and worship").first().waitFor();
    expect(await control.locator("aside").innerText()).toMatch(/Now/);

    expect((await post("/api/command", { type: "message", text: "From the phone" })).status).toBe(204);
    await control.locator('[aria-label="Stage preview"] .stage-message:has-text("From the phone")').waitFor();
    abort.abort();
  }, 30_000);

  it("edits today's running order from a phone", async () => {
    const schedule = () => control.locator("aside").innerText();
    // Default plan: Welcome, Praise and worship (now), Announcements, Offering, Sermon, Closing prayer.
    expect((await post("/api/command", { type: "removeUpcoming", index: 3 })).status).toBe(204);
    await expect.poll(async () => (await schedule()).includes("Offering"), { timeout: 5_000 }).toBe(false);
    expect((await post("/api/command", { type: "undoReorder" })).status).toBe(204);
    await expect.poll(async () => (await schedule()).includes("Offering"), { timeout: 5_000 }).toBe(true);
    expect((await post("/api/command", { type: "setRunItemMinutes", index: 4, minutes: 30 })).status).toBe(204);
    await expect.poll(async () => (await schedule()).includes("30 min"), { timeout: 5_000 }).toBe(true);
    expect((await post("/api/command", { type: "doNext", index: 5 })).status).toBe(204);
    await control.locator('[aria-label="Stage preview"] .stage-next:has-text("Closing prayer")').waitFor({ timeout: 5_000 });
    await control.getByRole("button", { name: "Save to plan" }).waitFor();
    // Order is now Welcome, Worship (now), Closing, Announcements, Offering, Sermon.
    // Start now goes straight to Sermon; the ones it jumps over stay in the order.
    expect((await post("/api/command", { type: "startNow", index: 5 })).status).toBe(204);
    await control.locator('[aria-label="Stage preview"]:has-text("Sermon")').waitFor({ timeout: 5_000 });
    expect(await schedule()).toContain("Offering");
  });

  it("never lets a phone change plans or settings", async () => {
    expect((await post("/api/command", { type: "savePlans", plans: [], activePlanId: "x" })).status).toBe(403);
    expect((await post("/api/command", { type: "saveSettings", settings: {} })).status).toBe(403);
    expect((await post("/api/command", { type: "editPlan", plan: {} })).status).toBe(403);
    expect((await post("/api/command", { type: "next" }, false)).status).toBe(401);
  });

  it("counts in step with the stage, second by second", async () => {
    const stage = await findWindow('[aria-label="Stage display"]');
    await app.evaluate(({ BrowserWindow }, url) => {
      const phoneWindow = new BrowserWindow({ width: 390, height: 844, show: false });
      void phoneWindow.loadURL(url);
    }, `${base}/`);
    const phone = await findWindow("#login-form");
    await phone.locator("#name").fill("Timing check");
    await phone.locator("#pin").fill(phonePin);
    await phone.getByRole("button", { name: "Connect" }).click();
    await phone.locator("#digits").filter({ hasText: /^\d+:\d\d$/ }).waitFor({ timeout: 5_000 });

    const stageDigits = () => stage.locator(".stage-digits").first().innerText();
    const phoneDigits = () => phone.locator("#digits").innerText();
    for (let sample = 0; sample < 6; sample += 1) {
      // Wait for the stage to flip to a new second, then compare mid-second.
      const before = await stageDigits();
      await expect.poll(stageDigits, { timeout: 2_000, interval: 20 }).not.toBe(before);
      await new Promise((resolve) => setTimeout(resolve, 450));
      const [onStage, onPhone] = await Promise.all([stageDigits(), phoneDigits()]);
      expect(onPhone).toBe(onStage);
    }
    // Tapping a preset on the phone shows it; tapping it again takes it off the stage.
    await phone.locator("#chips").getByRole("button", { name: "5 minutes" }).click();
    await stage.locator('.stage-message:has-text("5 minutes")').waitFor({ timeout: 5_000 });
    await phone.locator('#chips button.on:has-text("5 minutes")').waitFor({ timeout: 5_000 });
    await phone.locator("#chips").getByRole("button", { name: "5 minutes" }).click();
    await stage.locator(".stage-message").waitFor({ state: "detached", timeout: 5_000 });
    await app.evaluate(({ BrowserWindow }) => {
      for (const window of BrowserWindow.getAllWindows()) if (window.webContents.getURL().includes("127.0.0.1")) window.destroy();
    });
  }, 30_000);

  it("names each phone on the laptop and can disconnect one", async () => {
    const pin = await (async () => {
      await control.getByRole("button", { name: "Settings" }).click();
      await control.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Phone control" }).click();
      const value = (await control.getByLabel("Phone PIN").textContent())!.trim();
      await control.keyboard.press("Escape");
      return value;
    })();
    const adaLogin = await fetch(base + "/api/login", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Service-Timer": "1", "User-Agent": "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36" },
      body: JSON.stringify({ pin, name: "Ada" }),
    });
    const ada = adaLogin.headers.get("set-cookie")!.split(";")[0]!;
    const abort = new AbortController();
    const events = await fetch(base + "/api/events", { headers: { Cookie: ada }, signal: abort.signal });
    await events.body!.getReader().read();

    // The laptop says who connected, and the header button opens the list.
    await control.getByText("Ada connected from a phone").waitFor({ timeout: 5_000 });
    await control.getByRole("button", { name: "Connected phones" }).click();
    const list = control.getByRole("region", { name: "Signed-in phones" });
    await list.locator('[data-phone="Ada"]:has-text("Android phone · Chrome")').waitFor();
    await list.locator('[data-phone="Tester"]').waitFor();

    await list.getByRole("button", { name: "Disconnect Ada" }).click();
    await list.locator('[data-phone="Ada"]').getByRole("button", { name: "Disconnect", exact: true }).click();
    await list.locator('[data-phone="Ada"]').waitFor({ state: "detached", timeout: 5_000 });
    abort.abort();
    const asAda = await fetch(base + "/api/command", { method: "POST", headers: { "Content-Type": "application/json", "X-Service-Timer": "1", Cookie: ada }, body: JSON.stringify({ type: "pause" }) });
    expect(asAda.status).toBe(401);
    // Everyone else stays signed in.
    expect((await post("/api/command", { type: "dismissBanner" })).status).toBe(204);
    await control.keyboard.press("Escape");
  }, 30_000);

  it("signs phones out when a new PIN is made", async () => {
    await control.getByRole("button", { name: "Settings" }).click();
    await control.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Phone control" }).click();
    await control.getByRole("button", { name: "New PIN" }).click();
    await control.waitForTimeout(300);
    expect((await post("/api/command", { type: "pause" })).status).toBe(401);
    await control.keyboard.press("Escape");
  });
});
