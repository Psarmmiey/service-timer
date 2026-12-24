import { callsFor, type ArrangedInput, type VmixCommand, type VmixState } from "../shared/vmix";
import type { StreamAlert } from "../shared/ipc";
import type { VmixClient } from "./vmix-client";

/** A second Take this soon is a double click, which would swap the picture straight back. */
const TAKE_AGAIN_MS = 700;
/** A press that couldn't be sent for this long is dropped: acting on it late would be a surprise. */
const STALE_PRESS_MS = 4000;
/** How long vMix gets to start streaming before the console says it hasn't. */
const STREAM_START_MS = 12_000;

export type VmixConsoleOptions = {
  client: Pick<VmixClient, "connection" | "refresh" | "send">;
  arrange: (state: VmixState) => ArrangedInput[];
  onChange: () => void;
  streamStartMs?: number;
};

export type VmixConsole = {
  /** Send what a button does. Presses run one at a time, in order. */
  run: (command: VmixCommand) => Promise<void>;
  /** Call after every change in vMix, to notice the stream stopping by itself. */
  watch: () => void;
  /** Something a press couldn't do, for the control window to show once. */
  problem: () => { text: string; at: number } | undefined;
  streamAlert: () => StreamAlert | undefined;
  dismissStreamAlert: () => void;
  stop: () => void;
};

export function createVmixConsole(options: VmixConsoleOptions): VmixConsole {
  let queue: Promise<void> = Promise.resolve();
  let lastTakeAt = 0;
  let problem: { text: string; at: number } | undefined;
  let alert: StreamAlert | undefined;
  let wasStreaming = false;
  let stopAsked = false;
  let startTimer: NodeJS.Timeout | null = null;

  const report = (text: string) => {
    problem = { text, at: Math.max(Date.now(), (problem?.at ?? 0) + 1) };
    options.onChange();
  };

  const clearStartTimer = () => {
    if (startTimer) clearTimeout(startTimer);
    startTimer = null;
  };

  const watch = () => {
    const { connected, state } = options.client.connection();
    if (!connected || !state) return;
    if (state.streaming) {
      alert = undefined;
      clearStartTimer();
    } else {
      if (wasStreaming && !stopAsked) alert = "stopped";
      stopAsked = false;
    }
    wasStreaming = state.streaming;
  };

  const perform = async (command: VmixCommand, pressedAt: number) => {
    if (Date.now() - pressedAt > STALE_PRESS_MS) {
      report("vMix was too slow to answer, so that press was ignored. Check the picture and try again.");
      return;
    }
    // Read vMix fresh first: some functions (fade to black) are toggles, and a picture up to
    // half a second old could switch them the wrong way.
    const answered = await options.client.refresh(true);
    const { state } = options.client.connection();
    if (!answered || !state) {
      report("vMix isn't answering, so nothing was changed.");
      return;
    }
    const inputs = options.arrange(state);
    if ("key" in command && command.key !== undefined) {
      const input = inputs.find((item) => item.key === command.key);
      if (!input) {
        report("That input isn't in vMix any more.");
        return;
      }
      if (command.type === "vmixReconnect" && input.type.toLowerCase() === "ndi" && !input.ndiSource && !command.source) {
        report(`Add the NDI source name for ${input.name} in Arrange inputs first, so it can be selected again.`);
        return;
      }
    }
    if (command.type === "vmixStreaming") {
      alert = undefined;
      clearStartTimer();
      stopAsked = !command.on && state.streaming;
    }
    try {
      await options.client.send(callsFor(command, state, inputs));
    } catch {
      if (command.type === "vmixStreaming") stopAsked = false;
      report("vMix didn't accept that. Check the picture and try again.");
      return;
    }
    if (command.type === "vmixStreaming" && command.on && !options.client.connection().state?.streaming) {
      startTimer = setTimeout(() => {
        const now = options.client.connection();
        if (now.connected && !now.state?.streaming) {
          alert = "notStarted";
          options.onChange();
        }
      }, options.streamStartMs ?? STREAM_START_MS);
    }
  };

  return {
    run(command) {
      const pressedAt = Date.now();
      if (command.type === "vmixTake") {
        if (pressedAt - lastTakeAt < TAKE_AGAIN_MS) return queue;
        lastTakeAt = pressedAt;
      }
      queue = queue.then(() => perform(command, pressedAt)).catch((error: unknown) => console.error("vMix command failed", error));
      return queue;
    },
    watch,
    problem: () => problem,
    streamAlert: () => alert,
    dismissStreamAlert() {
      alert = undefined;
      options.onChange();
    },
    stop() {
      clearStartTimer();
      alert = undefined;
      wasStreaming = false;
      stopAsked = false;
    },
  };
}
