import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { _electron as electron, type ElectronApplication, type Page } from "playwright";

// One installation, different jobs: each computer chooses its apps and what opens first.

let app: ElectronApplication;
let control: Page;
let userData = "";
const shots = process.env.REPORT_SHOTS;

async function launch() {
  app = await electron.launch({ args: ["."], env: { ...process.env, NODE_ENV: "test", SERVICE_TIMER_E2E_FORCE_DUAL: "1", SERVICE_TIMER_USER_DATA: userData } });
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    for (const window of app.windows()) {
      if (await window.locator("header").count().catch(() => 0)) {
        control = window;
        await control.setViewportSize({ width: 1366, height: 720 });
        return;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 200));
  }
  throw new Error("No control window");
}

const stageVisible = () => app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows().find((window) => window.webContents.getURL().includes("stage"))?.isVisible() ?? false);
const menuLabels = () => app.evaluate(({ Menu }) => Menu.getApplicationMenu()?.items.map((item) => item.label) ?? []);
const openApps = async () => {
  await control.getByRole("button", { name: "Settings" }).click();
  await control.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Apps", exact: true }).click();
};

describe("choosing apps on a computer", () => {
  beforeAll(async () => {
    userData = await mkdtemp(join(tmpdir(), "service-timer-e2e-"));
    await launch();
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it("is just the timer until Stream is switched on", async () => {
    await control.getByText("Service Timer").first().waitFor();
    expect(await control.getByRole("tablist", { name: "Screen" }).count()).toBe(0);
    expect(await menuLabels()).toContain("Timer");
    await openApps();
    await control.getByRole("switch", { name: "Use Stream on this computer" }).click();
    await control.keyboard.press("Escape");
    await control.getByRole("tab", { name: "Stream" }).waitFor();
  }, 30_000);

  it("can be a Stream-only computer: no stage screen, no timer menus or settings", async () => {
    await openApps();
    if (shots) await control.screenshot({ path: join(shots, "apps-settings.png") });
    await control.getByRole("switch", { name: "Use the Timer on this computer" }).click();
    await control.keyboard.press("Escape");
    await control.getByText("Service Stream").waitFor();
    expect(await control.getByRole("tablist", { name: "Screen" }).count()).toBe(0);
    expect(await control.getByRole("button", { name: "Plans", exact: true }).count()).toBe(0);
    await expect.poll(stageVisible, { timeout: 5_000 }).toBe(false);
    await expect.poll(menuLabels, { timeout: 5_000 }).not.toContain("Timer");
    await control.getByRole("button", { name: "Settings" }).click();
    const sections = control.getByRole("navigation", { name: "Settings sections" });
    expect(await sections.getByRole("button", { name: "Stage display" }).count()).toBe(0);
    // The last app can't be switched off.
    await sections.getByRole("button", { name: "Apps", exact: true }).click();
    expect(await control.getByRole("switch", { name: "Use Stream on this computer" }).isDisabled()).toBe(true);
    await control.getByRole("switch", { name: "Use the Timer on this computer" }).click();
    await control.keyboard.press("Escape");
    await expect.poll(stageVisible, { timeout: 5_000 }).toBe(true);
  }, 30_000);

  it("asks at launch when set to, and opens the chosen app", async () => {
    await openApps();
    await control.getByRole("combobox", { name: "Open with" }).click();
    await control.getByRole("option", { name: "Ask each time" }).click();
    await control.keyboard.press("Escape");
    await app.close();
    await launch();
    await control.getByRole("heading", { name: "What are you doing today?" }).waitFor({ timeout: 10_000 });
    if (shots) await control.screenshot({ path: join(shots, "apps-choose.png") });
    await control.getByRole("button", { name: /^Stream/ }).click();
    await control.getByText("Service Stream").waitFor();
    await control.getByRole("tab", { name: "Timer" }).click();
    await control.getByText("Service Timer").first().waitFor();
  }, 60_000);
});
