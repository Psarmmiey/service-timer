/**
 * vMix as seen by the Stream console: what vMix reports, how the church has arranged its
 * inputs, and the plain rules for what each button does. Shared by the main process and the
 * control window; no Electron or Node here.
 */

export type VmixInput = {
  /** vMix's own id for the input (stays the same if inputs are reordered). */
  key: string;
  number: number;
  /** vMix input type, for example Capture, NDI, PowerPoint, Video, VideoList, Image, GT. */
  type: string;
  title: string;
  /** Running, Paused or Completed (for videos). */
  state: string;
};

export type VmixState = {
  inputs: VmixInput[];
  /** Input numbers on overlay channels 1 to 4 (null when the channel is off). */
  overlays: (number | null)[];
  preview: number;
  active: number;
  streaming: boolean;
  recording: boolean;
  fadeToBlack: boolean;
  /** vMix's External output, which feeds the "vMix Video" webcams the console plays. */
  external: boolean;
  version: string;
};

export type InputGroup = "camera" | "word" | "slides" | "videos" | "ontop" | "hidden";

export const GROUP_LABELS: Record<Exclude<InputGroup, "hidden">, string> = {
  camera: "Cameras",
  word: "Worship and Word",
  slides: "Slides",
  videos: "Videos",
  ontop: "On top",
};

/** How the church has arranged one vMix input, keyed by the input's vMix key. */
export type InputSetup = {
  name?: string;
  group?: InputGroup;
  /** For "On top" inputs: overlay channel 1 to 4. */
  channel?: number;
  /** For NDI inputs: the NDI source name, so Reconnect can select it again. */
  ndiSource?: string;
};

/**
 * Where the moving pictures for Preview and Live come from: a webcam name, "auto" or "off".
 * Live is "auto" unless set (the "vMix Video" webcam when there is one); Preview is "off" unless
 * set, because only vMix 4K, Pro and MAX can send Preview to a webcam (External 2).
 */
export type VideoChoice = "auto" | "off" | string;
export type VmixVideoSettings = { live?: VideoChoice; preview?: VideoChoice };

export type VmixSettings = {
  enabled: boolean;
  /** Usually http://127.0.0.1:8088 (vMix Settings, Web Controller). */
  url: string;
  inputs: Record<string, InputSetup>;
  video?: VmixVideoSettings;
};

// ---------- Reading vMix's XML ----------

function attr(tag: string, name: string): string | undefined {
  const match = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return match ? decodeXml(match[1]!) : undefined;
}

function decodeXml(text: string): string {
  return text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, "&");
}

function tagText(xml: string, name: string): string | undefined {
  const match = new RegExp(`<${name}>([^<]*)</${name}>`).exec(xml);
  return match ? decodeXml(match[1]!.trim()) : undefined;
}

/** Parse the state vMix returns from http://host:8088/api with no function. */
export function parseVmixXml(xml: string): VmixState {
  const inputsBlock = /<inputs>([\s\S]*?)<\/inputs>/.exec(xml)?.[1] ?? "";
  const inputs: VmixInput[] = [];
  for (const match of inputsBlock.matchAll(/<input\s[^>]*?(?:\/>|>)/g)) {
    const tag = match[0];
    const number = Number(attr(tag, "number"));
    const key = attr(tag, "key");
    if (!key || !Number.isFinite(number)) continue;
    inputs.push({ key, number, type: attr(tag, "type") ?? "", title: attr(tag, "title") ?? `Input ${number}`, state: attr(tag, "state") ?? "" });
  }
  const overlaysBlock = /<overlays>([\s\S]*?)<\/overlays>/.exec(xml)?.[1] ?? "";
  const overlays: (number | null)[] = [null, null, null, null];
  for (const match of overlaysBlock.matchAll(/<overlay number="(\d+)"[^>]*?(?:\/>|>([^<]*)<\/overlay>)/g)) {
    const channel = Number(match[1]);
    const value = match[2]?.trim();
    if (channel >= 1 && channel <= 4) overlays[channel - 1] = value ? Number(value) : null;
  }
  const yes = (name: string) => tagText(xml, name)?.toLowerCase() === "true";
  return {
    inputs,
    overlays,
    preview: Number(tagText(xml, "preview") ?? 0),
    active: Number(tagText(xml, "active") ?? 0),
    streaming: yes("streaming"),
    recording: yes("recording"),
    fadeToBlack: yes("fadeToBlack"),
    external: yes("external"),
    version: tagText(xml, "version") ?? "",
  };
}

// ---------- Arranging inputs ----------

/**
 * A first guess at where an input belongs, from its vMix type and title. The church can change
 * every one of these in Arrange inputs.
 */
export function guessSetup(input: VmixInput): InputSetup {
  const title = input.title.toLowerCase().trim();
  const type = input.type.toLowerCase();
  // Things volunteers never pick.
  if (/loopback|canvas|microphone|\bmic\b|\bzoom\b/.test(title) || type === "audio" || type === "zoom") return { group: "hidden" };
  // Graphics that sit on top of the picture.
  if (/logo|overlay|lower third|sermon title|giving/.test(title) || title === "offering") return { group: "ontop" };
  // Otherwise by what kind of input it is.
  if (type === "capture" || type === "srt" || type === "camera") return { group: "camera" };
  if (type === "ndi") return { group: "word" };
  if (type === "powerpoint") return { group: "slides" };
  if (type === "video" || type === "videolist" || type === "audiofile") return { group: "videos" };
  // Then by name.
  if (/camera|\bcam\b|capture|\bsrt\b/.test(title)) return { group: "camera" };
  if (/bible|song|lyric|easyworship/.test(title)) return { group: "word" };
  if (/\.mp4|\.mov|video|countdown|welcome|montage|up next/.test(title)) return { group: "videos" };
  return { group: "slides" };
}

/** A tidy name: the vMix title without file extensions, dates and "List - " prefixes. */
export function cleanName(title: string): string {
  return title
    .replace(/^list\s*-\s*/i, "")
    .replace(/\.(pptx?|mp4|mov|png|jpe?g|gtzip|xaml)\b.*$/i, "")
    .replace(/[_]+/g, " ")
    .replace(/\s+\d{6,8}\b/g, "")
    .replace(/\s+/g, " ")
    .trim() || title;
}

export type ArrangedInput = VmixInput & { name: string; group: InputGroup; channel?: number; ndiSource?: string };

/** Every vMix input with the church's arrangement applied (or the guess where there is none). */
export function arrange(state: VmixState, setup: Record<string, InputSetup>): ArrangedInput[] {
  let nextChannel = 1;
  return state.inputs.map((input) => {
    const saved = setup[input.key] ?? {};
    const guess = guessSetup(input);
    const group = saved.group ?? guess.group ?? "slides";
    const channel = group === "ontop" ? saved.channel ?? Math.min(4, nextChannel++) : undefined;
    return { ...input, name: saved.name?.trim() || cleanName(input.title), group, channel, ndiSource: saved.ndiSource };
  });
}

/** Which overlay channel (1 to 4) an input is showing on, if any. */
export function overlayChannelOf(state: VmixState, inputNumber: number): number | null {
  const index = state.overlays.findIndex((value) => value === inputNumber);
  return index >= 0 ? index + 1 : null;
}

/** The input "Back to camera" goes to: the first camera. */
export function homeCamera(inputs: ArrangedInput[]): ArrangedInput | undefined {
  return inputs.find((input) => input.group === "camera");
}

/**
 * Inputs on an overlay channel that were never meant to be "On top" (a camera or a full-screen
 * slide sent to an overlay by mistake). This is what turns the stream black or hides the camera.
 */
export function strayOverlays(state: VmixState, inputs: ArrangedInput[]): ArrangedInput[] {
  return state.overlays
    .map((number) => inputs.find((input) => input.number === number))
    .filter((input): input is ArrangedInput => Boolean(input && input.group !== "ontop"));
}

// ---------- Console commands ----------

export type VmixCommand =
  | { type: "vmixPreview"; key: string }
  | { type: "vmixTake"; transition: "Cut" | "Fade" }
  | { type: "vmixOnTop"; key: string; on: boolean }
  | { type: "vmixClearOnTop" }
  | { type: "vmixBackToCamera" }
  | { type: "vmixReconnect"; key: string }
  | { type: "vmixStreaming"; on: boolean }
  | { type: "vmixRecording"; on: boolean }
  | { type: "vmixExternal"; on: boolean };

/** One vMix API call: Function plus optional Input, Value and Duration. */
export type VmixCall = { Function: string; Input?: string; Value?: string; Duration?: number };

/** What each console button sends to vMix. Pure, so it can be tested without vMix. */
export function callsFor(command: VmixCommand, state: VmixState, inputs: ArrangedInput[]): VmixCall[] {
  const byKey = (key: string) => inputs.find((input) => input.key === key);
  switch (command.type) {
    case "vmixPreview": {
      const input = byKey(command.key);
      return input && input.group !== "ontop" && input.group !== "hidden" ? [{ Function: "PreviewInput", Input: input.key }] : [];
    }
    case "vmixTake":
      return command.transition === "Fade" ? [{ Function: "Fade", Duration: 600 }] : [{ Function: "Cut" }];
    case "vmixOnTop": {
      const input = byKey(command.key);
      if (!input || input.group !== "ontop" || !input.channel) return [];
      const showing = overlayChannelOf(state, input.number);
      if (command.on) return showing ? [] : [{ Function: `OverlayInput${input.channel}In`, Input: input.key }];
      return showing ? [{ Function: `OverlayInput${showing}Out` }] : [];
    }
    case "vmixClearOnTop":
      return [{ Function: "OverlayInputAllOff" }];
    case "vmixBackToCamera": {
      const camera = homeCamera(inputs);
      const calls: VmixCall[] = [{ Function: "OverlayInputAllOff" }];
      if (state.fadeToBlack) calls.push({ Function: "FadeToBlack" });
      if (camera) calls.push({ Function: "CutDirect", Input: camera.key });
      return calls;
    }
    case "vmixReconnect": {
      const input = byKey(command.key);
      if (!input) return [];
      if (input.type.toLowerCase() === "ndi" && input.ndiSource) return [{ Function: "NDISelectSourceByName", Input: input.key, Value: input.ndiSource }];
      return [{ Function: "Restart", Input: input.key }];
    }
    case "vmixStreaming":
      return [{ Function: command.on ? "StartStreaming" : "StopStreaming" }];
    case "vmixRecording":
      return [{ Function: command.on ? "StartRecording" : "StopRecording" }];
    case "vmixExternal":
      if (command.on === state.external) return [];
      return [{ Function: command.on ? "StartExternal" : "StopExternal" }];
  }
}

/** The address that returns vMix's state as XML. */
export function stateUrl(base: string): string {
  return new URL("/api/", base.endsWith("/") ? base : `${base}/`).toString();
}

export function callUrl(base: string, call: VmixCall): string {
  const url = new URL("/api/", base.endsWith("/") ? base : `${base}/`);
  url.searchParams.set("Function", call.Function);
  if (call.Input !== undefined) url.searchParams.set("Input", call.Input);
  if (call.Value !== undefined) url.searchParams.set("Value", call.Value);
  if (call.Duration !== undefined) url.searchParams.set("Duration", String(call.Duration));
  return url.toString();
}

// ---------- Moving pictures ----------

export type VideoDevice = { deviceId: string; label: string };

/** vMix's program webcam: "vMix Video", not "vMix Video External 2" or the YU12 variant. */
const isProgramWebcam = (label: string) => /^vmix video\b/i.test(label.trim()) && !/external|yu12/i.test(label);

/**
 * The webcam to play in the Preview or Live pane, or null for still pictures. Live on "auto"
 * finds vMix's program webcam; anything else must match a webcam name exactly.
 */
export function pickVideoDevice(devices: VideoDevice[], role: "live" | "preview", choice: VideoChoice | undefined): VideoDevice | null {
  const wanted = choice ?? (role === "live" ? "auto" : "off");
  if (wanted === "off") return null;
  if (wanted === "auto") return role === "live" ? devices.find((device) => isProgramWebcam(device.label)) ?? null : null;
  return devices.find((device) => device.label === wanted) ?? null;
}
