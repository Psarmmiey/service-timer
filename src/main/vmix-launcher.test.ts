import { afterEach, describe, expect, it, vi } from "vitest";
import { createVmixLauncher, findVmixProgram, type VmixLauncherOptions } from "./vmix-launcher";

const PROGRAM = "C:\\Program Files (x86)\\vMix\\vMix64.exe";
const PRESET = "D:\\Church\\Sunday Services.vmix";

function setup(overrides: Partial<VmixLauncherOptions> = {}) {
  const opened: string[] = [];
  const launcher = createVmixLauncher({
    getFiles: () => ({}),
    isConnected: async () => false,
    isRunning: async () => false,
    findProgram: () => PROGRAM,
    fileExists: () => true,
    openPath: async (path) => { opened.push(path); return ""; },
    onChange: () => undefined,
    ...overrides,
  });
  return { launcher, opened };
}

afterEach(() => vi.useRealTimers());

describe("opening vMix", () => {
  it("opens the chosen preset, or vMix itself when there is none", async () => {
    const plain = setup();
    await plain.launcher.open(false);
    expect(plain.opened).toEqual([PROGRAM]);
    const preset = setup({ getFiles: () => ({ preset: PRESET }) });
    await preset.launcher.open(false);
    expect(preset.opened).toEqual([PRESET]);
    expect(preset.launcher.opening()).toBe(true);
    expect(preset.launcher.arrived()).toBe(true);
    expect(preset.launcher.opening()).toBe(false);
    expect(preset.launcher.arrived()).toBe(false);
  });

  it("never opens a second copy", async () => {
    const connected = setup({ isConnected: async () => true });
    await connected.launcher.open(true);
    expect(connected.opened).toEqual([]);
    expect(connected.launcher.problem()).toBeUndefined();
    const running = setup({ isRunning: async () => true });
    await running.launcher.open(false);
    expect(running.opened).toEqual([]);
    expect(running.launcher.problem()).toContain("Web Controller");
  });

  it("opens by itself only once, so closing vMix on purpose isn't undone", async () => {
    const { launcher, opened } = setup();
    await launcher.open(true);
    launcher.arrived();
    await launcher.open(true);
    expect(opened).toHaveLength(1);
    await launcher.open(false);
    expect(opened).toHaveLength(2);
  });

  it("explains what went wrong", async () => {
    const moved = setup({ getFiles: () => ({ preset: PRESET }), fileExists: () => false });
    await moved.launcher.open(false);
    expect(moved.launcher.problem()).toContain("Sunday Services.vmix");
    const missing = setup({ findProgram: () => undefined });
    await missing.launcher.open(false);
    expect(missing.launcher.problem()).toContain("Can't find vMix");
    vi.useFakeTimers();
    const slow = setup({ timeoutMs: 1000 });
    await slow.launcher.open(false);
    vi.advanceTimersByTime(1100);
    expect(slow.launcher.problem()).toContain("taking a long time");
  });

  it("finds vMix where its installer puts it", () => {
    expect(findVmixProgram({ "ProgramFiles(x86)": "C:\\Program Files (x86)" }, (path) => path === PROGRAM)).toBe(PROGRAM);
    expect(findVmixProgram({}, () => false)).toBeUndefined();
  });
});
