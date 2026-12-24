import { mkdtempSync, readFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { startMockVmix, type MockVmix } from "../e2e/mock-vmix";
import { arrange } from "../shared/vmix";
import { inputKey } from "../shared/vmix-fixture";
import { createVmixClient, type VmixClient } from "./vmix-client";

let mock: MockVmix | null = null;
let client: VmixClient | null = null;
afterEach(async () => {
  client?.stop();
  await mock?.close();
  client = null;
  mock = null;
});

const until = async (check: () => boolean, ms = 4000) => {
  const deadline = Date.now() + ms;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("timed out");
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
};

function connect(url: string, videoPlaying?: () => { live: boolean; preview: boolean }) {
  client = createVmixClient({
    getUrl: () => url,
    videoPlaying,
    getInputs: (state) => arrange(state, {}),
    onChange: () => undefined,
    snapshotDir: mkdtempSync(join(tmpdir(), "vmix-snaps-")),
    makeThumb: async (path) => {
      try {
        return `data:image/jpeg;base64,${readFileSync(path).toString("base64")}`;
      } catch {
        return null;
      }
    },
  });
  client.start();
  return client;
}

describe("vMix connection", () => {
  it("reads vMix's state and sends commands", async () => {
    mock = await startMockVmix({ preview: 3, active: 1 });
    const vmix = connect(mock.url);
    await until(() => vmix.connection().connected);
    expect(vmix.connection().state?.inputs).toHaveLength(18);
    await vmix.send([{ Function: "PreviewInput", Input: inputKey(6) }, { Function: "Cut" }]);
    expect(vmix.connection().state?.active).toBe(6);
    expect(mock.calls).toEqual([`PreviewInput:${inputKey(6)}`, "Cut"]);
  });

  it("keeps pictures of the inputs, Preview and Live first", async () => {
    mock = await startMockVmix({ preview: 3, active: 1 });
    const vmix = connect(mock.url);
    await until(() => Boolean(vmix.thumb(inputKey(1)) && vmix.thumb(inputKey(3))), 6000);
    expect(vmix.thumb(inputKey(1))).toMatch(/^data:image\/jpeg;base64,\/9j\//);
    const snapped = mock.calls.filter((call) => call.startsWith("SnapshotInput")).slice(0, 2);
    expect(snapped.sort()).toEqual([`SnapshotInput:${inputKey(1)}`, `SnapshotInput:${inputKey(3)}`].sort());
    // Hidden inputs (Loopback, IG Canvas, Zoom, the microphone) are never snapped.
    await new Promise((resolve) => setTimeout(resolve, 1500));
    expect(mock.calls.some((call) => call === `SnapshotInput:${inputKey(15)}`)).toBe(false);
  }, 10_000);

  it("says plainly when vMix isn't there", async () => {
    const vmix = connect("http://127.0.0.1:9");
    await until(() => Boolean(vmix.connection().error));
    expect(vmix.connection()).toMatchObject({ connected: false });
    expect(vmix.connection().error).toContain("Web Controller");
  });

  it("rides out a drop: one missed read is ignored, then the last picture is kept", async () => {
    mock = await startMockVmix({ preview: 3, active: 1 });
    const vmix = connect(mock.url);
    await until(() => vmix.connection().connected);
    await mock.close();
    mock = null;
    await until(() => !vmix.connection().connected);
    expect(vmix.connection().state?.inputs).toHaveLength(18);
    vmix.stop();
    expect(vmix.connection().state).toBeUndefined();
  });

  it("doesn't mistake a login page for vMix", async () => {
    const page = createServer((_, response) => response.end("<html>Sign in</html>"));
    await new Promise<void>((resolve) => page.listen(0, "127.0.0.1", resolve));
    const vmix = connect(`http://127.0.0.1:${(page.address() as AddressInfo).port}`);
    await until(() => Boolean(vmix.connection().error));
    expect(vmix.connection()).toMatchObject({ connected: false, error: expect.stringContaining("password") as string });
    page.close();
  });

  it("skips snapshots of Preview and Live while they play real video", async () => {
    mock = await startMockVmix({ preview: 3, active: 1 });
    const vmix = connect(mock.url, () => ({ live: true, preview: true }));
    await until(() => mock!.calls.filter((call) => call.startsWith("SnapshotInput")).length >= 6, 8000);
    const snapped = mock.calls.filter((call) => call.startsWith("SnapshotInput")).slice(0, 6);
    // Round-robin through the cards only: the first turns never jump to Preview and Live together.
    const priorityPairs = snapped.slice(0, 2).every((call) => call === `SnapshotInput:${inputKey(1)}` || call === `SnapshotInput:${inputKey(3)}`);
    expect(priorityPairs).toBe(false);
    expect(vmix.connection().connected).toBe(true);
  }, 15_000);
});
