import type { ReportListEntry, ServiceRecord } from "./report";
import type { ArrangedInput, VmixCommand, VmixSettings, VmixState } from "./vmix";
import type { MonitorSettings, MonitorStatus } from "./monitor";
import type { Period } from "./period-report";
import type { Command, DerivedView, Plan } from "../engine";

/** The stream ended without anyone pressing Stop here, or Go live didn't take. */
export type StreamAlert = "stopped" | "notStarted";

/** The Stream console's view of vMix, sent to the control window. */
export type VmixStatus = {
  enabled: boolean;
  url: string;
  connected: boolean;
  error?: string;
  state?: VmixState;
  /** Every input with the church's arrangement applied. */
  inputs: ArrangedInput[];
  /** Inputs on an overlay that shouldn't be there (a camera or full-screen slide). */
  strays: ArrangedInput[];
  /** key → when its picture last changed. */
  thumbs: Record<string, number>;
  /** False when vMix is on another computer, where its snapshots can't be read. */
  pictures: boolean;
  /** Something a press couldn't do; at changes each time, so it is shown once. */
  problem?: { text: string; at: number };
  streamAlert?: StreamAlert;
  /** Can this computer open vMix by itself? Where: the program found or chosen. */
  launch: { possible: boolean; opening: boolean; problem?: string; program?: string };
};

/** The apps one installation can offer. Each computer chooses which it uses. */
export type AppName = "timer" | "stream" | "monitor";

export type Settings = {
  /** Which apps this computer uses. Only the Timer is on unless changed. */
  apps?: Partial<Record<AppName, boolean>>;
  /** What opens at launch: one app, or a choice each time. */
  startApp?: AppName | "ask";
  /** The Stream console (vMix control). Off until set up. */
  vmix?: VmixSettings;
  /** The NDI Monitor. Missing until someone has chosen feeds. */
  monitor?: MonitorSettings;
  stageDisplayId?: number;
  /** Show the timer on no screen at all, even with a second one connected. Default off. */
  stageOff?: boolean;
  timeUpStyle: "whole-screen" | "digits";
  pulse: boolean;
  openAtLogin: boolean;
  trayOnClose: boolean;
  keepAwake?: boolean;
  automaticUpdates?: boolean;
  /** Control window colour scheme. Defaults to following the operating system. */
  theme?: "system" | "light" | "dark";
  /** Default amber warning, in seconds, for items without their own (FR-3). */
  warnAtSeconds?: number;
  walkthroughSeen?: boolean;
  /** Show item names in capitals on the stage. Default on. */
  itemNamesUppercase?: boolean;
  /** Show the wrap-up message this many seconds before an item ends; 0 is off. Default 60. */
  wrapUpAtSeconds?: number;
  /** Wording of the wrap-up message. Default "Please wrap up". */
  wrapUpText?: string;
  /** Clear the stage message when the timer moves to another item. Default on. */
  clearMessageOnItemChange?: boolean;
  /** Flash the TIME UP sign while an item is over time. Default on. */
  flashTimeUp?: boolean;
  /** Replaced by flashTimeUp; kept so older settings files still load. */
  flashAtZero?: boolean;
  /** Red digits for this many seconds before 0:00. 0 turns it off. Default 30. */
  dangerAtSeconds?: number;
  /** Chime on the control laptop only, never the stage. Default "time-up". */
  chime?: "off" | "time-up" | "warning-and-time-up";
  /** How overtime is written on the stage. Default "plus" (+1:30). */
  overtimeSign?: "plus" | "minus";
  /** Serve the phone control page on the local network (FR-22). Default off. */
  phoneControl?: boolean;
  /** Let linked apps follow the timer, read-only. Default off. The apps themselves are in linked-apps.json. */
  linkedApps?: boolean;
  /** 4-digit PIN for phone control. */
  phonePin?: string;
};

/** What the laptop sees about each signed-in phone. Never includes the session token. */
export type PhoneInfo = {
  id: string;
  name: string;
  device: string;
  address: string;
  connected: boolean;
  signedInAt: number;
  lastSeenAt: number;
  lastAction?: { label: string; at: number };
};

export type WebControlStatus = {
  enabled: boolean;
  running: boolean;
  urls: string[];
  qrSvg?: string;
  pin?: string;
  clients: number;
  /** Signed-in phones, connected ones first. */
  phones?: PhoneInfo[];
  error?: string;
};

/** What the laptop sees about each linked app. Never includes its key or the key's hash. */
export type LinkedAppInfo = {
  id: string;
  app: string;
  /** The computer it runs on, as the app gave it. */
  name: string;
  address: string;
  connected: boolean;
  linkedAt: number;
  lastSeenAt: number;
};

export type LinkStatus = {
  running: boolean;
  urls: string[];
  error?: string;
  /** The six-digit code for linking one app, while it can be used. */
  code?: string;
  codeExpiresAt?: number;
  apps: LinkedAppInfo[];
};

export type UpdateStatus = {
  state: "idle" | "checking" | "available" | "downloading" | "ready" | "error";
  version?: string;
  message?: string;
  portable?: boolean;
  currentVersion?: string;
};

export type TimerCommand =
  | Command
  | { type: "savePlans"; plans: Plan[]; activePlanId: string }
  | { type: "saveSettings"; settings: Settings }
  | { type: "identifyDisplays" }
  | { type: "checkForUpdates" }
  | { type: "skipAutoStartToday" }
  | { type: "newPhonePin" }
  | VmixCommand
  | { type: "openVmix"; auto: boolean }
  /** The file picker runs in the main process; paths never come from the window. */
  | { type: "chooseVmixFile"; file: "preset" | "program" }
  | { type: "clearVmixPreset" }
  | { type: "dismissStreamAlert" }
  | { type: "dismissStoppedFeeds" }
  /** Full screen on one display: one feed, or all of them when there is no source. */
  | { type: "showFeed"; source?: string; displayId: number }
  | { type: "closeFeed" }
  | { type: "openNdiSite" }
  | { type: "exportReport"; id: string; format: "csv" | "pdf" | "print" }
  | { type: "deleteReport"; id: string }
  | { type: "exportPeriod"; period: Period; planName?: string; format: "csv" | "pdf" | "print" }
  /** Sign one phone out; with newPin, also change the PIN so it can't sign straight back in. */
  | { type: "disconnectPhone"; id: string; newPin?: boolean }
  | { type: "newLinkCode" }
  | { type: "cancelLinkCode" }
  | { type: "removeLinkedApp"; id: string }
  | { type: "restartToUpdate" };

export type DisplayOption = {
  id: number;
  label: string;
  isPrimary: boolean;
};

export type DisplayStatus = {
  /** off: switched off in Settings, whatever screens are connected. */
  mode: "stage-window" | "single-monitor" | "off";
  stageDisplayId?: number;
  banner?: string;
  /** Width / height of the stage screen, so the preview has the same shape (FR-9). */
  aspectRatio: number;
  displays: DisplayOption[];
};

export type AppState = {
  now: number;
  view: DerivedView;
  plan: Plan;
  display: DisplayStatus;
  plans: Plan[];
  activePlanId: string;
  settings: Settings;
  update: UpdateStatus;
  /** Open the walkthrough automatically (first run only). */
  showWalkthrough: boolean;
  web: WebControlStatus;
  links: LinkStatus;
  /** Past services, newest first. */
  reports: ReportListEntry[];
  vmix: VmixStatus;
  monitor: MonitorStatus;
  /** The last service that ended (not a short test), to offer its report. */
  lastEndedReportId?: string;
};

/** Menu bar items the control window carries out, because they open its dialogs or need its prompts. */
export type MenuAction =
  | "plans"
  | "pastePlan"
  | "importPlans"
  | "backupPlans"
  | "settings"
  | "phone"
  | "walkthrough"
  | "shortcuts"
  | "toggle"
  | "message"
  | "restart"
  | "stop"
  /** Main process opened a file chosen from File > Import; the text comes with it. */
  | "importFile"
  | "reports";

export type MenuFile = { name: string; text: string };

export type Api = {
  send: (command: TimerCommand) => void;
  onState: (callback: (state: AppState) => void) => () => void;
  onMenu: (callback: (action: MenuAction, file?: MenuFile) => void) => () => void;
  getReport: (id: string) => Promise<ServiceRecord | null>;
  /** A small picture of a vMix input, as a data URL. */
  getVmixThumb: (key: string) => Promise<string | null>;
  /** Ask for a line to the NDI receiver. It arrives as a window message holding a port. */
  openPictures: () => void;
  /** Tell the main process which panes are playing real video, so it skips their snapshots. */
  setVmixVideo: (live: boolean, preview: boolean) => void;
  /** Every record whose service date is between from and to (YYYY-MM-DD, inclusive). */
  getReportsBetween: (from: string, to: string) => Promise<ServiceRecord[]>;
};
