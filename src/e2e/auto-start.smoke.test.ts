import { mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, it } from "vitest";
import { _electron as electron, type ElectronApplication, type Page } from "playwright";

let app: ElectronApplication;
let control: Page | undefined;

describe("waiting to start by itself", () => {
  beforeAll(async () => {
    const userData = await mkdtemp(join(tmpdir(), "service-timer-e2e-"));
    const plan = { id: "today", name: "Today", startTime: "23:59", days: [0, 1, 2, 3, 4, 5, 6], autoStart: true, items: [{ id: "a", title: "Welcome", minutes: 5 }], updatedAt: "2026-12-24T00:00:00.000Z", kind: "recurring" };
    await writeFile(join(userData, "plans.json"), JSON.stringify({ plans: [plan], activePlanId: "today" }));
    app = await electron.launch({ args: ["."], env: { ...process.env, NODE_ENV: "test", SERVICE_TIMER_E2E_FORCE_DUAL: "1", SERVICE_TIMER_USER_DATA: userData } });
    const deadline = Date.now() + 30_000;
    while (!control && Date.now() < deadline) {
      for (const window of app.windows()) if (await window.locator('header:has-text("Service Timer")').count().catch(() => 0)) control = window;
      await new Promise((resolve) => setTimeout(resolve, 200));
    }
  }, 60_000);

  afterAll(async () => {
    await app?.close();
  });

  it("can be turned off for today", async () => {
    if (!control) throw new Error("No control window");
    await control.getByText("Auto-start is on").waitFor();
    await control.getByRole("button", { name: "Turn off auto-start today" }).click();
    await control.getByText("Auto-start is on").waitFor({ state: "detached", timeout: 5_000 });
  }, 20_000);
});
