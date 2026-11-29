import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { _electron as electron, type ElectronApplication, type Page } from "playwright";

// Skipping items during a service: they stay listed, struck through, and Next passes over them.

let app: ElectronApplication;
let control: Page;
let stage: Page;
const shots = process.env.REPORT_SHOTS;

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

const stageNext = () => stage.locator(".stage-next").innerText().then((text) => text.toUpperCase());

describe("skipping items", () => {
  beforeAll(async () => {
    app = await electron.launch({
      args: ["."],
      env: { ...process.env, NODE_ENV: "test", SERVICE_TIMER_E2E_FORCE_DUAL: "1", SERVICE_TIMER_USER_DATA: await mkdtemp(join(tmpdir(), "service-timer-e2e-")) },
    });
    control = await findWindow('header:has-text("Service Timer")');
    stage = await findWindow('[aria-label="Stage display"]');
    await control.setViewportSize({ width: 1366, height: 720 });
    await control.getByRole("button", { name: /^(Start now|Start)$/ }).click();
    // Depending on the time of day, a late start opens the prompt first.
    const lateStart = control.getByRole("dialog");
    if (await lateStart.waitFor({ timeout: 1_500 }).then(() => true, () => false)) {
      await lateStart.getByRole("radio", { name: /Start from the top/ }).click();
      await lateStart.getByRole("button", { name: "Start", exact: true }).click();
    }
    await control.waitForSelector("button:has-text('Pause')");
  }, 120_000);

  afterAll(async () => {
    await app?.close();
  });

  it("skips an upcoming item and brings it back", async () => {
    await expect.poll(stageNext, { timeout: 5_000 }).toContain("PRAISE AND WORSHIP");
    await control.getByRole("button", { name: "Skip Praise and worship" }).click();
    await expect.poll(stageNext).toContain("ANNOUNCEMENTS");
    await control.getByRole("button", { name: "Bring back Praise and worship" }).waitFor();
    expect(await control.locator("body").innerText()).toMatch(/finishes/);
    await control.getByRole("button", { name: "Bring back Praise and worship" }).click();
    await expect.poll(stageNext).toContain("PRAISE AND WORSHIP");
  }, 30_000);

  it("jumps to an item and skips the ones in between, then Next passes over them", async () => {
    // Start now shows when pointing at the row.
    expect(await control.getByRole("button", { name: "Start Sermon now" }).isVisible()).toBe(false);
    await control.locator('[data-tour="schedule"]').getByText("Sermon", { exact: true }).hover();
    await control.getByRole("button", { name: "Start Sermon now" }).click();
    const dialog = control.getByRole("dialog");
    await dialog.getByText(/Praise and worship, Announcements, Offering are in between/).waitFor();
    await dialog.getByRole("button", { name: "Start now, skip them" }).click();
    await expect.poll(() => stage.locator(".stage-title").innerText()).toBe("SERMON");
    expect(await stageNext()).toContain("CLOSING PRAYER");
    const schedule = control.locator('[data-tour="schedule"]');
    await expect.poll(() => schedule.getByText("Skipped", { exact: true }).count()).toBe(3);
    if (shots) await control.screenshot({ path: join(shots, "skip-items.png") });

    // Skip an upcoming item too, then Previous goes back to the item that actually ran.
    await control.getByRole("button", { name: "Skip Closing prayer" }).click();
    await expect.poll(stageNext).not.toContain("CLOSING PRAYER");
    await control.getByRole("button", { name: "Bring back Closing prayer" }).click();
    await control.keyboard.press("p");
    await expect.poll(() => stage.locator(".stage-title").innerText()).toBe("WELCOME AND OPENING PRAYER");
  }, 30_000);
});
