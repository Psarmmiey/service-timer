import { afterEach, describe, expect, it, vi } from "vitest";
import { arrange, parseVmixXml, type VmixCall } from "../shared/vmix";
import { inputKey, vmixXml, type FixtureState } from "../shared/vmix-fixture";
import { createVmixConsole } from "./vmix-console";

function setup(options: { answers?: boolean } = {}) {
  const fixture: FixtureState = { preview: 3, active: 1, overlays: [], streaming: false, recording: false, fadeToBlack: false };
  const sent: VmixCall[] = [];
  const vmix = { answers: options.answers ?? true, refuses: false };
  const console_ = createVmixConsole({
    client: {
      connection: () => ({ connected: vmix.answers, state: parseVmixXml(vmixXml(fixture)) }),
      refresh: async () => vmix.answers,
      send: async (calls) => {
        if (vmix.refuses) throw new Error("500");
        sent.push(...calls);
      },
    },
    arrange: (state) => arrange(state, {}),
    onChange: () => undefined,
    streamStartMs: 1000,
  });
  return { fixture, sent, vmix, console_ };
}

afterEach(() => vi.useRealTimers());

describe("pressing buttons", () => {
  it("treats a double click on Take as one, since a second would swap the picture back", async () => {
    const { console_, sent } = setup();
    void console_.run({ type: "vmixTake", transition: "Cut" });
    await console_.run({ type: "vmixTake", transition: "Cut" });
    expect(sent).toEqual([{ Function: "Cut" }]);
  });

  it("says when a press did nothing", async () => {
    const { console_, vmix, sent } = setup({ answers: false });
    await console_.run({ type: "vmixClearOnTop" });
    expect(console_.problem()?.text).toContain("isn't answering");
    vmix.answers = true;
    await console_.run({ type: "vmixPreview", key: "gone" });
    expect(console_.problem()?.text).toContain("isn't in vMix any more");
    await console_.run({ type: "vmixReconnect", key: inputKey(6) });
    expect(console_.problem()?.text).toContain("Add the NDI source name");
    vmix.refuses = true;
    await console_.run({ type: "vmixClearOnTop" });
    expect(console_.problem()?.text).toContain("didn't accept");
    expect(sent).toEqual([]);
  });
});

describe("watching the stream", () => {
  it("warns when it stops by itself, not when stopped here", async () => {
    const { console_, fixture } = setup();
    fixture.streaming = true;
    console_.watch();
    fixture.streaming = false;
    console_.watch();
    expect(console_.streamAlert()).toBe("stopped");
    fixture.streaming = true;
    console_.watch();
    expect(console_.streamAlert()).toBeUndefined();
    await console_.run({ type: "vmixStreaming", on: false });
    fixture.streaming = false;
    console_.watch();
    expect(console_.streamAlert()).toBeUndefined();
  });

  it("warns when Go live doesn't take", async () => {
    vi.useFakeTimers();
    const { console_ } = setup();
    await console_.run({ type: "vmixStreaming", on: true });
    expect(console_.streamAlert()).toBeUndefined();
    vi.advanceTimersByTime(1100);
    expect(console_.streamAlert()).toBe("notStarted");
  });
});
