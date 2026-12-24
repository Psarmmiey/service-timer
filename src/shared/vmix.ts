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
  /** Milliseconds, for videos and lists. */
  position?: number;
  duration?: number;
  /** Only inputs that carry sound have these. */
  sound?: { muted: boolean; level: number; volume: number };
  loop?: boolean;
  /** The tracks in a vMix List, in order. */
  tracks?: { name: string; selected: boolean }[];
  /** The words in a title, such as Headline.Text. */
  texts?: { name: string; value: string }[];
};

/** vMix's main sound output. Volume is vMix's own slider, 0 to 100; level is the louder side's amplitude, 0 to 1. */
export type MasterSound = { muted: boolean; volume: number; level: number };

export type VmixState = {
  inputs: VmixInput[];
  /** Input numbers on each overlay channel, 1 first (null when off). vMix has 4, or 8 in newer versions. */
  overlays: (number | null)[];
  preview: number;
  active: number;
  streaming: boolean;
  recording: boolean;
  fadeToBlack: boolean;
  /** vMix's External output, which feeds the "vMix Video" webcams the console plays. */
  external: boolean;
  /** Missing when vMix doesn't report it. */
  master?: MasterSound;
  version: string;
};

export type InputGroup = "camera" | "word" | "slides" | "videos" | "ontop" | "hidden";

export const GROUP_LABELS: Record<Exclude<InputGroup, "hidden">, string> = {
  camera: "Cameras",
  word: "Worship and Word",
  slides: "Slides",
  videos: "Videos and music",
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
  /** Open vMix when the Stream screen opens, if it isn't already running. */
  autoOpen?: boolean;
  /** The .vmix preset to open it with. Chosen in the main process, never typed. */
  preset?: string;
  /** Where vMix is installed, only when it isn't in the usual place. */
  program?: string;
};

export const DEFAULT_VMIX_URL = "http://127.0.0.1:8088";

/** A usable vMix address from what someone typed ("192.168.1.20" is enough), or null. */
export function tidyVmixUrl(text: string): string | null {
  const typed = text.trim();
  if (!typed) return DEFAULT_VMIX_URL;
  const withScheme = /^[a-z]+:\/\//i.test(typed) ? typed : `http://${typed}`;
  if (!/^https?:\/\//i.test(withScheme) || !URL.canParse(withScheme)) return null;
  const url = new URL(withScheme);
  if (url.username || url.password) return null;
  const portTyped = /^https?:\/\/[^/]*:\d+(\/|$)/i.test(withScheme);
  return `${url.protocol}//${url.hostname}:${portTyped ? url.port || (url.protocol === "https:" ? 443 : 80) : 8088}`;
}

// ---------- Reading vMix's XML ----------

function attr(tag: string, name: string): string | undefined {
  const match = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return match ? decodeXml(match[1]!) : undefined;
}

function decodeXml(text: string): string {
  return text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&apos;/g, "'")
    .replace(/&#(x[0-9a-f]+|\d+);/gi, (whole, code: string) => {
      const point = /^x/i.test(code) ? parseInt(code.slice(1), 16) : Number(code);
      return point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : whole;
    })
    .replace(/&amp;/g, "&");
}

function tagText(xml: string, name: string): string | undefined {
  // Running vMix adds attributes, for example <recording duration="8" filename1="...">True</recording>.
  const match = new RegExp(`<${name}(?:\\s[^>]*)?>([^<]*)</${name}>`).exec(xml);
  return match ? decodeXml(match[1]!.trim()) : undefined;
}

const isTrue = (text: string | undefined) => text?.trim().toLowerCase() === "true";

function numberAttr(tag: string, name: string): number | undefined {
  const text = attr(tag, name);
  const value = Number(text);
  return text && Number.isFinite(value) ? value : undefined;
}

const levelOf = (tag: string) => Math.max(numberAttr(tag, "meterF1") ?? 0, numberAttr(tag, "meterF2") ?? 0);

/** vMix reports volume as amplitude (0 to 100) but its sliders and SetVolume use the fourth root. */
const sliderVolume = (tag: string) => Math.round(100 * (Math.max(0, numberAttr(tag, "volume") ?? 100) / 100) ** 0.25);

/** A track's name from the full path vMix gives. */
const trackName = (path: string) => (path.split(/[\\/]/).pop() ?? path).replace(/\.[a-z0-9]{2,4}$/i, "").replace(/_+/g, " ").trim() || path;

function parseInput(attributes: string, body: string): VmixInput | null {
  const tag = ` ${attributes}`;
  const number = Number(attr(tag, "number"));
  const key = attr(tag, "key");
  if (!key || !Number.isFinite(number)) return null;
  const texts = [...body.matchAll(/<text\s([^>]*?)(?:\/>|>([^<]*)<\/text>)/g)]
    .map((match) => ({ name: attr(` ${match[1]}`, "name") ?? "", value: decodeXml(match[2] ?? "") }))
    .filter((text) => text.name);
  const tracks = [...(/<list>([\s\S]*?)<\/list>/.exec(body)?.[1] ?? "").matchAll(/<item(\s[^>]*?)?>([^<]*)<\/item>/g)]
    .map((match) => ({ name: trackName(decodeXml(match[2]!.trim())), selected: isTrue(attr(match[1] ?? "", "selected")) }));
  // Only inputs with sound report a volume.
  const hasSound = numberAttr(tag, "volume") !== undefined;
  return {
    key,
    number,
    type: attr(tag, "type") ?? "",
    title: attr(tag, "title") ?? `Input ${number}`,
    state: attr(tag, "state") ?? "",
    position: numberAttr(tag, "position"),
    duration: numberAttr(tag, "duration"),
    sound: hasSound ? { muted: isTrue(attr(tag, "muted")), level: levelOf(tag), volume: sliderVolume(tag) } : undefined,
    loop: isTrue(attr(tag, "loop")),
    tracks: tracks.length ? tracks : undefined,
    texts: texts.length ? texts : undefined,
  };
}

/** Parse the state vMix returns from http://host:8088/api with no function. */
export function parseVmixXml(xml: string): VmixState {
  const inputsBlock = /<inputs>([\s\S]*?)<\/inputs>/.exec(xml)?.[1] ?? "";
  const inputs = [...inputsBlock.matchAll(/<input\s([^>]*?)(?:\/>|>([\s\S]*?)<\/input>)/g)]
    .map((match) => parseInput(match[1]!, match[2] ?? ""))
    .filter((input): input is VmixInput => input !== null);
  // Extra mixes have their own preview and active; the console is about the main one.
  const rest = xml.replace(/<inputs>[\s\S]*?<\/inputs>/, "").replace(/<mix\s[\s\S]*?<\/mix>/g, "");
  const overlaysBlock = /<overlays>([\s\S]*?)<\/overlays>/.exec(rest)?.[1] ?? "";
  const overlays: (number | null)[] = [null, null, null, null];
  for (const match of overlaysBlock.matchAll(/<overlay\s([^>]*?)(?:\/>|>([^<]*)<\/overlay>)/g)) {
    const channel = numberAttr(` ${match[1]}`, "number") ?? 0;
    if (channel < 1 || channel > 16) continue;
    while (overlays.length < channel) overlays.push(null);
    overlays[channel - 1] = Number(match[2]?.trim()) || null;
  }
  const master = /<master\s([^>]*?)\/?>/.exec(rest)?.[1];
  const yes = (name: string) => isTrue(tagText(rest, name));
  return {
    inputs,
    overlays,
    preview: Number(tagText(rest, "preview") ?? 0),
    active: Number(tagText(rest, "active") ?? 0),
    streaming: yes("streaming"),
    recording: yes("recording"),
    fadeToBlack: yes("fadeToBlack"),
    external: yes("external"),
    master: master === undefined ? undefined : {
      muted: isTrue(attr(` ${master}`, "muted")),
      volume: sliderVolume(` ${master}`),
      level: levelOf(` ${master}`),
    },
    version: tagText(rest, "version") ?? "",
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

/** Longest name the settings file accepts; long video titles are cut to it. */
export const MAX_NAME = 60;

export type ArrangedInput = VmixInput & { name: string; group: InputGroup; channel?: number; ndiSource?: string };

/** Every vMix input with the church's arrangement applied (or the guess where there is none). */
export function arrange(state: VmixState, setup: Record<string, InputSetup>): ArrangedInput[] {
  let nextChannel = 1;
  return state.inputs.map((input) => {
    const saved = setup[input.key] ?? {};
    const guess = guessSetup(input);
    const group = saved.group ?? guess.group ?? "slides";
    const channel = group === "ontop" ? saved.channel ?? Math.min(4, nextChannel++) : undefined;
    return { ...input, name: saved.name?.trim() || cleanName(input.title).slice(0, MAX_NAME).trim(), group, channel, ndiSource: saved.ndiSource };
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

/** What the transport buttons under a pane do for this input: step through it, play it, or both. */
export function transportFor(input: VmixInput | undefined): { steps?: "slide" | "track"; plays: boolean } {
  switch (input?.type.toLowerCase()) {
    case "powerpoint":
    case "photos":
      return { steps: "slide", plays: false };
    case "videolist":
      return { steps: "track", plays: true };
    case "video":
    case "audiofile":
      return { plays: true };
    default:
      return { plays: false };
  }
}

// ---------- Console commands ----------

export type VmixCommand =
  | { type: "vmixPreview"; key: string }
  | { type: "vmixTake"; transition: "Cut" | "Fade" }
  | { type: "vmixOnTop"; key: string; on: boolean }
  | { type: "vmixClearOnTop" }
  /** Take off only what shouldn't be on an overlay, leaving the logo and other graphics up. */
  | { type: "vmixFixStrays" }
  | { type: "vmixLiftBlack" }
  | { type: "vmixBackToCamera" }
  /** Next or previous slide, or item in a list. */
  | { type: "vmixStep"; key: string; forward: boolean }
  | { type: "vmixPlay"; key: string; on: boolean }
  | { type: "vmixRestart"; key: string }
  /** Go to a track in a list; index counts from 0. */
  | { type: "vmixTrack"; key: string; index: number }
  | { type: "vmixLoop"; key: string; on: boolean }
  | { type: "vmixVolume"; key: string; volume: number }
  /** One input's sound, or everything going out when there is no key. */
  | { type: "vmixSound"; key?: string; on: boolean }
  | { type: "vmixWords"; key: string; texts: { name: string; value: string }[] }
  /** source: the NDI name to select, when it is known better than Arrange inputs knows it. */
  | { type: "vmixReconnect"; key: string; source?: string }
  | { type: "vmixStreaming"; on: boolean }
  | { type: "vmixRecording"; on: boolean }
  | { type: "vmixExternal"; on: boolean };

/** One vMix API call: a Function and its optional parameters. */
export type VmixCall = { Function: string; Input?: string; SelectedName?: string; Value?: string; Duration?: number };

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
    case "vmixFixStrays":
      return strayOverlays(state, inputs).map((input) => ({ Function: `OverlayInput${overlayChannelOf(state, input.number)}Out` }));
    case "vmixLiftBlack":
      return state.fadeToBlack ? [{ Function: "FadeToBlack" }] : [];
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
      const source = command.source ?? input.ndiSource;
      if (input.type.toLowerCase() === "ndi" && source) return [{ Function: "NDISelectSourceByName", Input: input.key, Value: source }];
      return [{ Function: "Restart", Input: input.key }];
    }
    case "vmixStep": {
      const input = byKey(command.key);
      const { steps } = transportFor(input);
      if (!input || !steps) return [];
      return [{ Function: `${command.forward ? "Next" : "Previous"}${steps === "slide" ? "Picture" : "Item"}`, Input: input.key }];
    }
    case "vmixPlay": {
      const input = byKey(command.key);
      return input && transportFor(input).plays ? [{ Function: command.on ? "Play" : "Pause", Input: input.key }] : [];
    }
    case "vmixRestart": {
      const input = byKey(command.key);
      return input && transportFor(input).plays ? [{ Function: "Restart", Input: input.key }] : [];
    }
    case "vmixTrack": {
      const input = byKey(command.key);
      // vMix counts list items from 1.
      return input?.tracks?.[command.index] ? [{ Function: "SelectIndex", Input: input.key, Value: String(command.index + 1) }] : [];
    }
    case "vmixLoop": {
      const input = byKey(command.key);
      return input && transportFor(input).plays ? [{ Function: command.on ? "LoopOn" : "LoopOff", Input: input.key }] : [];
    }
    case "vmixVolume": {
      const input = byKey(command.key);
      return input?.sound ? [{ Function: "SetVolume", Input: input.key, Value: String(Math.round(Math.min(100, Math.max(0, command.volume)))) }] : [];
    }
    case "vmixSound": {
      if (command.key === undefined) return [{ Function: command.on ? "MasterAudioOn" : "MasterAudioOff" }];
      const input = byKey(command.key);
      return input?.sound ? [{ Function: command.on ? "AudioOn" : "AudioOff", Input: input.key }] : [];
    }
    case "vmixWords": {
      const input = byKey(command.key);
      if (!input) return [];
      // Only words that are in the title and really changed.
      return command.texts
        .filter((text) => input.texts?.some((now) => now.name === text.name && now.value !== text.value))
        .map((text) => ({ Function: "SetText", Input: input.key, SelectedName: text.name, Value: text.value }));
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
  if (call.SelectedName !== undefined) url.searchParams.set("SelectedName", call.SelectedName);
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
