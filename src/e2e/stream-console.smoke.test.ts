import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { _electron as electron, type ElectronApplication, type Page } from "playwright";
import { inputKey } from "../shared/vmix-fixture";
import { startMockVmix, type MockVmix } from "./mock-vmix";

// The Stream console driving a pretend vMix laid out like the church's Sunday session.

let app: ElectronApplication;
let control: Page;
let vmix: MockVmix;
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

const until = async (check: () => boolean, ms = 5000) => {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("timed out waiting for vMix");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
};

const consoleArea = () => control.getByLabel("Stream console");

describe("stream console", () => {
  beforeAll(async () => {
    vmix = await startMockVmix({ preview: 3, active: 1 });
    app = await electron.launch({
      args: ["."],
      env: { ...process.env, NODE_ENV: "test", SERVICE_TIMER_E2E_FORCE_DUAL: "1", SERVICE_TIMER_E2E_FAKE_CAMERA: "1", SERVICE_TIMER_USER_DATA: await mkdtemp(join(tmpdir(), "service-timer-e2e-")) },
    });
    control = await findWindow('header:has-text("Service Timer")');
    await control.setViewportSize({ width: 1366, height: 720 });
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await vmix?.close();
  });

  it("connects to vMix from the Stream screen", async () => {
    // Stream is off until a computer switches it on.
    expect(await control.getByRole("tab", { name: "Stream" }).count()).toBe(0);
    await control.getByRole("button", { name: "Settings" }).click();
    await control.getByRole("navigation", { name: "Settings sections" }).getByRole("button", { name: "Apps", exact: true }).click();
    await control.getByRole("switch", { name: "Use Stream on this computer" }).click();
    await control.keyboard.press("Escape");
    await control.getByRole("tab", { name: "Stream" }).click();
    await control.getByRole("textbox", { name: "vMix address" }).fill(vmix.url);
    await control.getByRole("button", { name: "Connect" }).click();
    await consoleArea().waitFor({ timeout: 10_000 });
    // Hidden inputs never appear; everything else has a card with a picture.
    const cards = consoleArea().getByLabel("Inputs");
    await cards.getByRole("button", { name: "Preview USB Capture HDMI" }).waitFor();
    for (const hidden of ["LOOPBACK", "IG CANVAS", "Zoom", "Offline - Audio Microphone"]) {
      expect(await cards.getByRole("button", { name: `Preview ${hidden}` }).count()).toBe(0);
    }
    await consoleArea().locator("figure img").first().waitFor({ timeout: 8_000 });
  }, 30_000);

  it("previews, then takes", async () => {
    await consoleArea().getByLabel("Inputs").getByRole("button", { name: "Preview Announcement", exact: true }).click();
    await until(() => vmix.state.preview === 6);
    await consoleArea().getByRole("button", { name: "Take" }).click();
    await until(() => vmix.state.active === 6 && vmix.state.preview === 1);
    await consoleArea().getByLabel("Inputs").getByText("LIVE").waitFor();
    if (shots) {
      await control.waitForTimeout(1500);
      await control.screenshot({ path: join(shots, "stream-console.png") });
    }
  }, 30_000);

  it("puts graphics on top and takes them off, never a camera", async () => {
    const onTop = consoleArea().getByLabel("On top of the picture");
    await onTop.getByRole("button", { name: /Corner logo/ }).click();
    await until(() => vmix.state.overlays.includes(17));
    await onTop.getByRole("button", { name: /Corner logo/ }).and(control.locator('[aria-pressed="true"]')).waitFor();
    await onTop.getByRole("button", { name: /Corner logo/ }).click();
    await until(() => !vmix.state.overlays.includes(17));
    expect(await onTop.getByRole("button", { name: /USB Capture/ }).count()).toBe(0);
  }, 30_000);

  it("spots a camera stuck on an overlay and fixes it", async () => {
    vmix.state.overlays = [null, 1, null, null];
    const alert = consoleArea().getByRole("alert");
    await alert.getByText("USB Capture HDMI is on an overlay").waitFor({ timeout: 5_000 });
    if (shots) await control.screenshot({ path: join(shots, "stream-stray.png") });
    await alert.getByRole("button", { name: "Fix it" }).click();
    await until(() => vmix.state.overlays.every((value) => value === null));
    await alert.waitFor({ state: "detached" });
  }, 30_000);

  it("goes back to the camera from anything", async () => {
    Object.assign(vmix.state, { active: 7, overlays: [17, 4, null, null], fadeToBlack: true });
    await consoleArea().getByRole("button", { name: "Back to camera" }).click();
    await until(() => vmix.state.active === 1 && !vmix.state.fadeToBlack && vmix.state.overlays.every((value) => value === null));
  }, 30_000);

  it("goes live and records after asking", async () => {
    await consoleArea().getByRole("button", { name: "Go live" }).click();
    await control.getByRole("dialog").getByRole("button", { name: "Go live" }).click();
    await until(() => vmix.state.streaming);
    await consoleArea().getByText("On air").waitFor();
    await consoleArea().getByRole("button", { name: "Record" }).click();
    await until(() => vmix.state.recording);
  }, 30_000);

  it("stops the stream from here, and says so when it stops by itself", async () => {
    const stopHere = async () => {
      await consoleArea().getByRole("region", { name: "Stream and recording" }).getByRole("button", { name: "Stop" }).first().click();
      await control.getByRole("dialog").getByRole("button", { name: "Stop stream" }).click();
      await until(() => !vmix.state.streaming);
      await consoleArea().getByText("Not streaming").waitFor();
    };
    await stopHere();
    expect(await consoleArea().getByText("The stream has stopped").count()).toBe(0);
    vmix.state.streaming = true;
    await consoleArea().getByText("On air").waitFor();
    vmix.state.streaming = false;
    await consoleArea().getByText("The stream has stopped").waitFor();
    await consoleArea().getByRole("button", { name: "Go live again" }).click();
    await until(() => vmix.state.streaming);
    await consoleArea().getByText("The stream has stopped").waitFor({ state: "detached" });
  }, 30_000);

  it("steps slides under Preview and on the card", async () => {
    await consoleArea().getByLabel("Inputs").getByRole("button", { name: "Preview Announcement Church" }).click();
    await consoleArea().getByRole("group", { name: "Preview controls" }).getByRole("button", { name: "Next slide" }).click();
    await until(() => vmix.calls.includes(`NextPicture:${inputKey(3)}`));
    await consoleArea().getByRole("button", { name: "Previous slide of RCCG Stirling" }).click();
    await until(() => vmix.calls.includes(`PreviousPicture:${inputKey(18)}`));
  }, 30_000);

  it("plays music in the background without touching the picture", async () => {
    const before = [vmix.state.active, vmix.state.preview];
    vmix.state.mutedInputs = [10];
    await consoleArea().getByRole("button", { name: /^Open player for 05 Day by Day/ }).click();
    const dialog = control.getByRole("dialog");
    await dialog.getByText("nobody can hear it").waitFor();
    if (shots) await control.screenshot({ path: join(shots, "stream-player.png") });
    await dialog.getByRole("button", { name: /^Sound from/ }).click();
    await until(() => !vmix.state.mutedInputs?.includes(10));
    await dialog.getByRole("button", { name: /07 It Is Well/ }).click();
    await until(() => vmix.state.track === 3);
    await dialog.getByRole("button", { name: "Repeat" }).click();
    await until(() => vmix.state.loopInputs?.includes(10) === true);
    await dialog.getByRole("slider").fill("40");
    await until(() => vmix.state.volumes?.[10] === 40);
    await dialog.getByRole("button", { name: "Pause" }).click();
    await until(() => vmix.state.pausedInputs?.includes(10) === true);
    await dialog.getByRole("button", { name: "Done" }).click();
    expect([vmix.state.active, vmix.state.preview]).toEqual(before);
  }, 30_000);

  it("warns when all sound is off and switches it on", async () => {
    vmix.state.masterMuted = true;
    await consoleArea().getByRole("button", { name: "Turn sound on" }).click();
    await until(() => vmix.state.masterMuted === false);
    await consoleArea().getByRole("button", { name: "Turn sound on" }).waitFor({ state: "detached" });
    await consoleArea().getByRole("region", { name: "Sound" }).getByRole("button", { name: "Inputs" }).click();
    // The microphone is hidden from the cards but still needs a sound switch.
    await control.getByRole("dialog").getByRole("button", { name: /Sound from Offline - Audio Microphone/ }).waitFor();
    if (shots) await control.screenshot({ path: join(shots, "stream-sound.png") });
    await control.getByRole("dialog").getByRole("button", { name: "Done" }).click();
  }, 30_000);

  it("changes the words on the sermon title", async () => {
    await consoleArea().getByRole("button", { name: "Change the words on Sermon Title Overlay" }).click();
    const dialog = control.getByRole("dialog");
    await dialog.getByLabel("Headline").fill("Grace & truth");
    await dialog.getByRole("button", { name: "Save" }).click();
    await until(() => vmix.state.words?.["Headline.Text"] === "Grace & truth");
  }, 30_000);

  it("uses the window for Preview and Live, keeping the cards in view", async () => {
    for (const size of [{ width: 1366, height: 720 }, { width: 1920, height: 1010 }]) {
      await control.setViewportSize(size);
      await control.waitForTimeout(300);
      const live = (await consoleArea().locator("figure").nth(1).boundingBox())!;
      const cards = (await consoleArea().getByLabel("Inputs").boundingBox())!;
      expect(live.width).toBeGreaterThan(size.width * 0.3);
      expect(size.height - cards.y).toBeGreaterThan(170);
      if (shots) await control.screenshot({ path: join(shots, `stream-${size.width}.png`) });
    }
    if (shots) {
      await control.emulateMedia({ colorScheme: "dark" });
      await control.waitForTimeout(300);
      await control.screenshot({ path: join(shots, "stream-dark.png") });
      await control.emulateMedia({ colorScheme: "light" });
    }
    await control.setViewportSize({ width: 1366, height: 720 });
  }, 30_000);

  it("explains a press it can't do", async () => {
    await consoleArea().getByLabel("Inputs").getByRole("button", { name: "Reconnect Announcement", exact: true }).click();
    await control.getByText("Add the NDI source name for Announcement").waitFor();
  }, 30_000);

  it("arranges inputs: plain names and the NDI source to reconnect", async () => {
    await consoleArea().getByRole("button", { name: "Arrange inputs" }).click();
    const dialog = control.getByRole("dialog");
    await dialog.getByRole("textbox", { name: "Name for Announcement", exact: true }).fill("Lyrics full screen");
    await dialog.getByRole("textbox", { name: "NDI source for Announcement" }).fill("MSI (EasyWorship - Live)");
    if (shots) await control.screenshot({ path: join(shots, "stream-arrange.png") });
    await dialog.getByRole("button", { name: "Save" }).click();
    const cards = consoleArea().getByLabel("Inputs");
    await cards.getByRole("button", { name: "Preview Lyrics full screen" }).waitFor();
    await cards.getByRole("button", { name: "Reconnect Lyrics full screen" }).click();
    await until(() => vmix.calls.includes(`NDISelectSourceByName:${inputKey(6)}`));
  }, 30_000);

  it("plays vMix's webcam in Live and Preview, switching External on, and falls back to stills", async () => {
    const kind = (role: string) => consoleArea().getByTestId(`${role}-kind`).textContent();
    // The pretend camera isn't called vMix Video, so nothing plays by itself and External stays off.
    expect(await kind("live")).toBe("Still");
    expect(vmix.calls).not.toContain("StartExternal");

    await consoleArea().getByRole("button", { name: "Video" }).click();
    await control.getByRole("combobox", { name: "Live video" }).click();
    await control.getByRole("option", { name: "fake_device_0" }).click();
    await until(() => vmix.calls.includes("StartExternal"));
    await control.getByRole("combobox", { name: "Preview video" }).click();
    await control.getByRole("option", { name: "fake_device_0" }).click();
    if (shots) await control.screenshot({ path: join(shots, "stream-video-settings.png") });
    await control.getByRole("button", { name: "Done" }).click();

    const playing = (label: string) => control.getByLabel(label).evaluate((video: HTMLVideoElement) => video.videoWidth > 0 && !video.paused);
    await expect.poll(() => playing("Live video"), { timeout: 10_000 }).toBe(true);
    await expect.poll(() => playing("Preview video"), { timeout: 10_000 }).toBe(true);
    expect(await kind("live")).toBe("Video");
    expect(await kind("preview")).toBe("Video");
    if (shots) await control.screenshot({ path: join(shots, "stream-video.png") });

    // External switched off in vMix: back to stills, with a way to switch it on again.
    vmix.state.external = false;
    await expect.poll(() => kind("live"), { timeout: 5_000 }).toBe("Still");
    await consoleArea().getByRole("status").getByRole("button", { name: "Turn on" }).click();
    await expect.poll(() => kind("live"), { timeout: 10_000 }).toBe("Video");

    // Back to still pictures.
    await consoleArea().getByRole("button", { name: "Video" }).click();
    await control.getByRole("combobox", { name: "Live video" }).click();
    await control.getByRole("option", { name: "Still pictures" }).click();
    await control.getByRole("button", { name: "Done" }).click();
    await expect.poll(() => kind("live"), { timeout: 5_000 }).toBe("Still");
    expect(await control.getByLabel("Live video").count()).toBe(0);
  }, 60_000);

  it("keeps the console on screen when vMix drops out, and carries on when it returns", async () => {
    const port = Number(new URL(vmix.url).port);
    const state = vmix.state;
    await vmix.close();
    await control.getByText("Lost touch with vMix").waitFor({ timeout: 10_000 });
    expect(await consoleArea().getByLabel("Inputs").getByRole("button", { name: /^Preview / }).count()).toBeGreaterThan(5);
    if (shots) await control.screenshot({ path: join(shots, "stream-lost.png") });
    vmix = await startMockVmix(state, port);
    await control.getByText("Lost touch with vMix").waitFor({ state: "detached", timeout: 10_000 });
  }, 30_000);
});

describe("opening vMix by itself", () => {
  it("opens vMix with the Stream screen and connects when it's ready", async () => {
    // Borrow a free port, then let go of it: vMix isn't running yet.
    const placeholder = await startMockVmix();
    const port = Number(new URL(placeholder.url).port);
    await placeholder.close();
    const userData = await mkdtemp(join(tmpdir(), "service-timer-e2e-"));
    const launch = async () => {
      app = await electron.launch({ args: ["."], env: { ...process.env, NODE_ENV: "test", SERVICE_TIMER_E2E_FAKE_VMIX_LAUNCH: "1", SERVICE_TIMER_USER_DATA: userData } });
      control = await findWindow('header');
    };
    await launch();
    await control.getByRole("button", { name: "Settings" }).click();
    const sections = control.getByRole("navigation", { name: "Settings sections" });
    await sections.getByRole("button", { name: "Apps", exact: true }).click();
    await control.getByRole("switch", { name: "Use Stream on this computer" }).click();
    await control.getByRole("combobox", { name: "Open with" }).click();
    await control.getByRole("option", { name: "Stream" }).click();
    await sections.getByRole("button", { name: "Stream" }).click();
    await control.getByRole("textbox", { name: "vMix address" }).fill(`127.0.0.1:${port}`);
    await control.getByRole("button", { name: "Save" }).click();
    await expect.poll(() => control.getByRole("textbox", { name: "vMix address" }).inputValue()).toBe(`http://127.0.0.1:${port}`);
    await control.getByRole("switch", { name: "Open vMix automatically" }).click();
    if (shots) await control.screenshot({ path: join(shots, "stream-settings.png") });
    await control.waitForTimeout(500);
    await app.close();

    await launch();
    await control.getByText("Opening vMix. This screen connects by itself").waitFor({ timeout: 10_000 });
    if (shots) await control.screenshot({ path: join(shots, "stream-opening.png") });
    const opened = await startMockVmix({}, port);
    await consoleArea().getByLabel("Inputs").waitFor({ timeout: 10_000 });
    await app.close();
    await opened.close();
  }, 90_000);
});
