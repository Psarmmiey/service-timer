import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { _electron as electron, type ElectronApplication, type Locator, type Page } from "playwright";
import { startFakeFeed, type FakeFeed } from "./fake-ndi";
import { startMockVmix, type MockVmix } from "./mock-vmix";
import { inputKey } from "../shared/vmix-fixture";

// Real NDI feeds from this process, watched by the app. No EasyWorship or vMix needed.

let app: ElectronApplication;
let control: Page;
let vmix: MockVmix;
const feeds: Record<string, FakeFeed> = {};
const shots = process.env.REPORT_SHOTS;
const LYRICS = "EasyWorship - Live";
const OUTPUT = "vMix - Output 1";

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

const shot = async (name: string) => { if (shots) await control.screenshot({ path: join(shots, `monitor-${name}.png`) }); };
/** The colour a quarter of the way in, once a picture has been drawn. */
const colourOf = (canvas: Locator) => canvas.evaluate((element) => {
  const { width, height } = element as HTMLCanvasElement;
  return width ? [...(element as HTMLCanvasElement).getContext("2d")!.getImageData(width / 4, height - 10, 1, 1).data.slice(0, 3)] : [];
});
const widthOf = (canvas: Locator) => canvas.evaluate((element) => (element as HTMLCanvasElement).width);
const tile = (name: string) => control.getByRole("button", { name: `Open ${name}`, exact: true });

describe("NDI monitor", () => {
  beforeAll(async () => {
    vmix = await startMockVmix();
    feeds.lyrics = await startFakeFeed(LYRICS, { colour: [200, 40, 40], still: true, tone: true });
    feeds.output = await startFakeFeed(OUTPUT, { colour: [40, 40, 220] });
    feeds.other = await startFakeFeed("Test Pattern", { colour: [40, 200, 40] });
    app = await electron.launch({
      args: ["."],
      env: { ...process.env, NODE_ENV: "test", SERVICE_TIMER_E2E_FORCE_DUAL: "1", SERVICE_TIMER_E2E_NDI_IPS: "127.0.0.1", SERVICE_TIMER_USER_DATA: await mkdtemp(join(tmpdir(), "service-timer-e2e-")) },
    });
    control = await findWindow('header:has-text("Service Timer")');
    await control.setViewportSize({ width: 1366, height: 720 });
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await Promise.all(Object.values(feeds).map((feed) => feed.stop()));
    await vmix?.close();
  });

  it("finds the feeds on the network and lets people name them", async () => {
    expect(await control.getByRole("tab", { name: "Monitor" }).count()).toBe(0);
    await control.getByRole("button", { name: "Settings" }).click();
    await control.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Apps", exact: true }).click();
    await control.getByRole("switch", { name: "Use Monitor on this computer" }).click();
    await control.keyboard.press("Escape");
    await control.getByRole("tab", { name: "Monitor" }).click();
    await control.getByRole("switch", { name: `Watch ${feeds.other!.source}` }).waitFor({ timeout: 20_000 });
    // EasyWorship and vMix are on already; anything else is a choice.
    expect(await control.getByRole("switch", { name: `Watch ${feeds.lyrics!.source}` }).isChecked()).toBe(true);
    expect(await control.getByRole("switch", { name: `Watch ${feeds.other!.source}` }).isChecked()).toBe(false);
    await control.getByRole("textbox", { name: `Name for ${feeds.lyrics!.source}` }).fill("Lyrics");
    await shot("first-time");
    await control.getByRole("button", { name: "Start watching" }).click();
    await control.getByText("All 2 feeds are coming through.").waitFor({ timeout: 20_000 });
  }, 60_000);

  it("shows the right picture for each feed, with its real size", async () => {
    await expect.poll(() => colourOf(tile("Lyrics").locator("canvas")), { timeout: 10_000 }).toSatisfy(([red = 0, , blue = 0]: number[]) => red > 150 && blue < 90);
    await expect.poll(() => colourOf(tile(OUTPUT).locator("canvas")), { timeout: 10_000 }).toSatisfy(([red = 0, , blue = 0]: number[]) => blue > 150 && red < 90);
    await tile("Lyrics").getByText(/^720p · \d+ fps$/).waitFor({ timeout: 15_000 });
    await shot("wall");
  }, 40_000);

  it("opens one feed large at full quality, with its sound level", async () => {
    await tile("Lyrics").click();
    const big = control.locator("canvas").first();
    await expect.poll(() => widthOf(big), { timeout: 15_000 }).toBe(1280);
    await control.getByRole("img", { name: "Sound is coming through" }).waitFor({ timeout: 10_000 });
    expect(await control.getByRole("switch", { name: "Listen on this computer" }).isChecked()).toBe(false);
    await shot("one-feed");
  }, 40_000);

  it("reconnects a feed in vMix, even with Stream switched off", async () => {
    await control.getByRole("textbox", { name: "vMix address" }).fill(vmix.url);
    await control.getByRole("button", { name: "Connect" }).click();
    const button = control.getByRole("button", { name: "Reconnect in vMix" });
    await button.waitFor({ timeout: 10_000 });
    expect(await button.isDisabled()).toBe(true);
    await control.getByRole("combobox", { name: "Where it goes" }).click();
    await control.getByRole("option", { name: /vMix: 5 / }).click();
    await expect.poll(() => button.isEnabled()).toBe(true);
    await button.click();
    await expect.poll(() => vmix.calls).toContain(`NDISelectSourceByName:${inputKey(5)}`);
  }, 30_000);

  it("fills a screen with one feed, never the stage's, and Esc closes it", async () => {
    await control.getByRole("button", { name: "Full screen" }).click();
    expect(await control.getByRole("button", { name: /showing the stage timer/ }).isDisabled()).toBe(true);
    await control.getByRole("button", { name: /this laptop/ }).click();
    const full = await findWindow("text=Esc to close");
    await expect.poll(() => widthOf(full.locator("canvas")), { timeout: 15_000 }).toBe(1280);
    // The window can close before the key press is acknowledged.
    await full.keyboard.press("Escape").catch(() => undefined);
    await expect.poll(() => full.isClosed(), { timeout: 5_000 }).toBe(true);
  }, 40_000);

  it("warns when a feed stops, on Stream too but never on the Timer, and clears when it comes back", async () => {
    await control.getByRole("button", { name: "Back to all feeds" }).click();
    await feeds.lyrics!.stop();
    await control.getByRole("alert").getByText("Lyrics has stopped.").waitFor({ timeout: 15_000 });
    await tile("Lyrics").getByText(/Stopped \d+ s ago$/).waitFor();
    // The last picture stays, even after looking at another screen.
    expect(await tile("Lyrics").locator("canvas").getAttribute("data-drawn")).toBe("true");
    await shot("stopped");
    await control.getByRole("tab", { name: "Timer" }).click();
    await control.getByRole("button", { name: "Plans" }).waitFor();
    expect(await control.getByText("Lyrics has stopped.").count()).toBe(0);
    expect(await control.getByLabel("A feed has stopped").count()).toBe(0);
    await shot("stopped-on-timer");
    await control.getByRole("button", { name: "Settings" }).click();
    await control.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Apps", exact: true }).click();
    await control.getByRole("switch", { name: "Use Stream on this computer" }).click();
    await control.keyboard.press("Escape");
    await control.getByRole("tab", { name: /^Stream/ }).click();
    await control.getByRole("alert").getByText("Lyrics has stopped.").waitFor();
    expect(await control.getByLabel("A feed has stopped").count()).toBe(1);
    await control.getByRole("alert").getByRole("button", { name: /Lyrics has stopped/ }).click();
    await control.getByText("1 of 2 feeds coming through.").waitFor();
    // Back under the same name but, like a restarted app, at a different address.
    const squatter = await startFakeFeed("Squatter", { colour: [0, 0, 0] });
    feeds.lyrics = await startFakeFeed(LYRICS, { colour: [200, 40, 40], still: true, tone: true });
    await control.getByText("All 2 feeds are coming through.").waitFor({ timeout: 30_000 });
    expect(await control.getByRole("alert").count()).toBe(0);
    await squatter.stop();
  }, 80_000);

  it("keeps the timer going and starts again if the receiver crashes", async () => {
    const pid = await app.evaluate(({ app: electronApp }) => electronApp.getAppMetrics().find((metric) => metric.name === "NDI receiver")?.pid);
    expect(pid).toBeTruthy();
    process.kill(pid!, "SIGKILL");
    await control.getByText("Monitor stopped and is starting again.").waitFor({ timeout: 10_000 });
    await expect.poll(() => control.getByRole("alert").count(), { timeout: 20_000 }).toBe(0);
    const canvas = tile(OUTPUT).locator("canvas");
    const picture = () => canvas.evaluate((element) => (element as HTMLCanvasElement).toDataURL().length + (element as HTMLCanvasElement).toDataURL());
    const before = await picture();
    await expect.poll(picture, { timeout: 20_000 }).not.toBe(before);
    expect(await control.getByRole("alert").count()).toBe(0);
  }, 60_000);

  it("watches nine feeds at once and names every one that dies together", async () => {
    const extra = await Promise.all(Array.from({ length: 7 }, (_, index) => startFakeFeed(`vMix - Extra ${index + 1}`, { colour: [30 * index, 120, 200 - 20 * index], width: 640, height: 360 })));
    for (const feed of extra) {
      const name = feed.source.replace(/^.*\((.*)\)$/, "$1");
      await control.getByRole("switch", { name: `Watch New: ${name}` }).click({ timeout: 15_000 });
      await control.getByRole("switch", { name: `Watch ${name}`, exact: true }).waitFor();
    }
    await control.getByText("All 9 feeds are coming through.").waitFor({ timeout: 30_000 });
    await expect.poll(() => control.locator('canvas[data-drawn="true"]').count(), { timeout: 15_000 }).toBe(9);
    await shot("nine-feeds");
    await Promise.all(extra.slice(5).map((feed) => feed.stop()));
    const alert = control.getByRole("alert");
    await alert.getByText("vMix - Extra 6 and vMix - Extra 7 have stopped.").waitFor({ timeout: 20_000 });
    await alert.getByText(/^.*They all come from .+, so check that computer first\.$/).waitFor();
    await shot("two-stopped");
    await alert.getByRole("button", { name: "Dismiss" }).click();
    await expect.poll(() => alert.count()).toBe(0);
    await Promise.all(extra.slice(0, 5).map((feed) => feed.stop()));
  }, 120_000);
});
