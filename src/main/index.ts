import { app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, powerSaveBlocker, screen, shell, Tray } from "electron";
// electron-updater is CommonJS; a named ESM import crashes the main process on launch.
import electronUpdater from "electron-updater";
import { existsSync, readdirSync, unlinkSync } from "node:fs";
import { readFile, writeFile } from "node:fs/promises";
import { basename, join } from "node:path";
import QRCode from "qrcode";
import { applyMessageRules, createIdleState, createWaitingState, derive, isLive, reduce, type Item, type Plan, type RunState } from "../engine";
import { chooseTodaysPlan, localDateString, planStartMs } from "../engine/schedule";
import { chooseStagePlacement, type DisplayInfo, type StagePlacement } from "./display-selection";
import { createJsonStore, type JsonStore } from "./storage";
import type { AppState, DisplayStatus, LinkStatus, MenuAction, Settings, TimerCommand, UpdateStatus, VmixStatus, WebControlStatus } from "../shared/ipc";
import { menuTemplate } from "./menu";
import { createNdiMonitor } from "./ndi-monitor";
import { isMonitorSettings, type MonitorStatus } from "../shared/monitor";
import { createVmixClient } from "./vmix-client";
import { createVmixConsole } from "./vmix-console";
import { createVmixLauncher, findVmixProgram, isVmixRunning } from "./vmix-launcher";
import { arrange, DEFAULT_VMIX_URL, strayOverlays, type VmixCommand, type VmixSettings } from "../shared/vmix";
import { observe, type Cause } from "./service-recorder";
import { listEntry, summarise, toCsv, toHtml, type ReportListEntry, type ServiceRecord } from "../shared/report";
import { periodCsv, periodHtml, periodRange, summarisePeriod, type Period } from "../shared/period-report";
import type { Command } from "../engine";
import { createLinkedApps, linkSnapshot } from "./linked-apps";
import { createWebControl, DEFAULT_PHONE_PORT, lanAddresses, newPin } from "./web-control";
import { canCheckForUpdates, canInstallUpdate, UPDATE_CHECK_INTERVAL_MS, UPDATE_RETRY_MS } from "./update-policy";

// Loaded on first use, not at startup.
const autoUpdater = () => electronUpdater.autoUpdater;

// Tests (and anyone running a second copy) can point the app at its own data folder.
if (process.env.SERVICE_TIMER_USER_DATA) app.setPath("userData", process.env.SERVICE_TIMER_USER_DATA);

const STAGE_BANNER = process.platform === "darwin"
  ? "No second screen found. Check the cable, and that the display is set to extend rather than mirror."
  : "No second screen found. Check the cable and that Windows is set to Extend (Win+P).";
const TICK_MS = 250;

const defaultPlan: Plan = {
  id: "sunday-service",
  name: "Sunday service",
  startTime: "09:45",
  days: [0],
  autoStart: true,
  items: [
    { id: "welcome", title: "Welcome and opening prayer", minutes: 5, warnAtSeconds: 120 },
    { id: "worship", title: "Praise and worship", minutes: 20, warnAtSeconds: 120 },
    { id: "announcements", title: "Announcements", minutes: 5, warnAtSeconds: 120 },
    { id: "offering", title: "Offering", minutes: 10, warnAtSeconds: 120 },
    { id: "sermon", title: "Sermon", minutes: 40, warnAtSeconds: 120 },
    { id: "closing", title: "Closing prayer", minutes: 5, warnAtSeconds: 120 },
  ],
  updatedAt: "2026-11-26T00:00:00.000Z",
  kind: "recurring",
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null;
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === "number" && Number.isFinite(value);
}

function isInteger(value: unknown): value is number {
  return isFiniteNumber(value) && Number.isInteger(value);
}

const GROUPS = new Set(["camera", "word", "slides", "videos", "ontop", "hidden"]);

function isVmixSettings(value: unknown): value is VmixSettings {
  if (!isRecord(value) || typeof value.enabled !== "boolean" || typeof value.url !== "string" || !/^https?:\/\//.test(value.url)) return false;
  if (!isRecord(value.inputs)) return false;
  return Object.values(value.inputs).every((setup) => isRecord(setup)
    && (setup.name === undefined || (typeof setup.name === "string" && setup.name.length <= 60))
    && (setup.group === undefined || (typeof setup.group === "string" && GROUPS.has(setup.group)))
    && (setup.channel === undefined || (isInteger(setup.channel) && setup.channel >= 1 && setup.channel <= 4))
    && (setup.ndiSource === undefined || (typeof setup.ndiSource === "string" && setup.ndiSource.length <= 200)))
    && (value.autoOpen === undefined || typeof value.autoOpen === "boolean")
    && [value.preset, value.program].every((path) => path === undefined || typeof path === "string")
    && (value.video === undefined || (isRecord(value.video)
      && [value.video.live, value.video.preview].every((choice) => choice === undefined || (typeof choice === "string" && choice.length <= 200))));
}

function isSettings(value: unknown): value is Settings {
  if (!isRecord(value)) return false;
  return (value.stageDisplayId === undefined || isInteger(value.stageDisplayId))
    && (value.stageOff === undefined || typeof value.stageOff === "boolean")
    && (value.timeUpStyle === "whole-screen" || value.timeUpStyle === "digits")
    && typeof value.pulse === "boolean"
    && typeof value.openAtLogin === "boolean"
    && typeof value.trayOnClose === "boolean"
    && (value.automaticUpdates === undefined || typeof value.automaticUpdates === "boolean")
    && (value.keepAwake === undefined || typeof value.keepAwake === "boolean")
    && (value.theme === undefined || value.theme === "system" || value.theme === "light" || value.theme === "dark")
    && (value.warnAtSeconds === undefined || (isInteger(value.warnAtSeconds) && value.warnAtSeconds >= 0 && value.warnAtSeconds <= 1800))
    && (value.walkthroughSeen === undefined || typeof value.walkthroughSeen === "boolean")
    && (value.flashAtZero === undefined || typeof value.flashAtZero === "boolean")
    && (value.flashTimeUp === undefined || typeof value.flashTimeUp === "boolean")
    && (value.itemNamesUppercase === undefined || typeof value.itemNamesUppercase === "boolean")
    && (value.wrapUpAtSeconds === undefined || (isFiniteNumber(value.wrapUpAtSeconds) && value.wrapUpAtSeconds >= 0 && value.wrapUpAtSeconds <= 900))
    && (value.wrapUpText === undefined || (typeof value.wrapUpText === "string" && value.wrapUpText.length <= 80))
    && (value.clearMessageOnItemChange === undefined || typeof value.clearMessageOnItemChange === "boolean")
    && (value.vmix === undefined || isVmixSettings(value.vmix))
    && (value.apps === undefined || (isRecord(value.apps)
      && (value.apps.timer === undefined || typeof value.apps.timer === "boolean")
      && (value.apps.stream === undefined || typeof value.apps.stream === "boolean")
      && (value.apps.monitor === undefined || typeof value.apps.monitor === "boolean")
      && (value.apps.timer !== false || value.apps.stream === true || value.apps.monitor === true)))
    && (value.monitor === undefined || isMonitorSettings(value.monitor))
    && (value.startApp === undefined || value.startApp === "timer" || value.startApp === "stream" || value.startApp === "monitor" || value.startApp === "ask")
    && (value.dangerAtSeconds === undefined || (isInteger(value.dangerAtSeconds) && value.dangerAtSeconds >= 0 && value.dangerAtSeconds <= 600))
    && (value.chime === undefined || value.chime === "off" || value.chime === "time-up" || value.chime === "warning-and-time-up")
    && (value.overtimeSign === undefined || value.overtimeSign === "plus" || value.overtimeSign === "minus")
    && (value.phoneControl === undefined || typeof value.phoneControl === "boolean")
    && (value.linkedApps === undefined || typeof value.linkedApps === "boolean")
    && (value.phonePin === undefined || (typeof value.phonePin === "string" && /^\d{4}$/.test(value.phonePin)));
}

function isItem(value: unknown): value is Item {
  if (!isRecord(value)) return false;
  return typeof value.id === "string"
    && typeof value.title === "string"
    && isFiniteNumber(value.minutes)
    && value.minutes >= 0.5
    && (value.note === undefined || typeof value.note === "string")
    && (value.warnAtSeconds === undefined || isFiniteNumber(value.warnAtSeconds));
}

function isPlan(value: unknown): value is Plan {
  if (!isRecord(value)) return false;
  return typeof value.id === "string"
    && typeof value.name === "string"
    && typeof value.startTime === "string"
    && /^([01]\d|2[0-3]):[0-5]\d$/.test(value.startTime)
    && Array.isArray(value.days)
    && value.days.every((day) => isInteger(day) && day >= 0 && day <= 6)
    && typeof value.autoStart === "boolean"
    && (value.autoAdvanceSeconds === undefined || isFiniteNumber(value.autoAdvanceSeconds))
    && Array.isArray(value.items)
    && value.items.every(isItem)
    && typeof value.updatedAt === "string"
    && (value.kind === "recurring" || value.kind === "oneOff")
    && (value.date === undefined || typeof value.date === "string");
}

function isTimerCommand(value: unknown): value is TimerCommand {
  if (!isRecord(value) || typeof value.type !== "string") return false;
  switch (value.type) {
    case "start":
    case "pause":
    case "resume":
    case "next":
    case "previous":
    case "restartItem":
    case "stop":
    case "undoReorder":
    case "clearMessage":
    case "dismissBanner":
      return true;
    case "savePlans":
      return Array.isArray(value.plans) && value.plans.every(isPlan)
        && typeof value.activePlanId === "string";
    case "saveSettings":
      return isSettings(value.settings);
    case "startChoice":
      return (value.mode === "catchUp" || value.mode === "fromTop" || value.mode === "fromItem")
        && (value.index === undefined || isInteger(value.index));
    case "adjust":
      return isFiniteNumber(value.ms);
    case "editPlan":
      return isPlan(value.plan);
    case "insertAfterCurrent":
      return isItem(value.item);
    case "reorder":
      return isInteger(value.fromIndex) && isInteger(value.toIndex);
    case "moveUp":
    case "moveDown":
    case "doNext":
    case "removeUpcoming":
    case "skipUpcoming":
    case "unskipUpcoming":
      return isInteger(value.index);
    case "startNow":
      return isInteger(value.index) && (value.skipBetween === undefined || typeof value.skipBetween === "boolean");
    case "setRunItemMinutes":
      return isInteger(value.index) && isFiniteNumber(value.minutes) && value.minutes >= 0.5 && value.minutes <= 600;
    case "message":
      return typeof value.text === "string" && (value.flash === undefined || typeof value.flash === "boolean");
    case "blackout":
      return typeof value.on === "boolean";
    case "setMessageFlash":
      return typeof value.flash === "boolean";
    case "skipAutoStartToday":
    case "clearVmixPreset":
    case "dismissStreamAlert":
    case "dismissStoppedFeeds":
    case "closeFeed":
    case "openNdiSite":
    case "vmixClearOnTop":
    case "vmixFixStrays":
    case "vmixLiftBlack":
    case "vmixBackToCamera":
      return true;
    case "openVmix":
      return typeof value.auto === "boolean";
    case "chooseVmixFile":
      return value.file === "preset" || value.file === "program";
    case "vmixRestart":
    case "vmixPreview":
      return typeof value.key === "string";
    case "vmixReconnect":
      return typeof value.key === "string" && (value.source === undefined || (typeof value.source === "string" && value.source.length <= 300));
    case "showFeed":
      return isInteger(value.displayId) && (value.source === undefined || typeof value.source === "string");
    case "vmixOnTop":
      return typeof value.key === "string" && typeof value.on === "boolean";
    case "vmixTake":
      return value.transition === "Cut" || value.transition === "Fade";
    case "vmixStep":
      return typeof value.key === "string" && typeof value.forward === "boolean";
    case "vmixTrack":
      return typeof value.key === "string" && isInteger(value.index) && value.index >= 0;
    case "vmixVolume":
      return typeof value.key === "string" && isFiniteNumber(value.volume) && value.volume >= 0 && value.volume <= 100;
    case "vmixLoop":
    case "vmixPlay":
      return typeof value.key === "string" && typeof value.on === "boolean";
    case "vmixSound":
      return (value.key === undefined || typeof value.key === "string") && typeof value.on === "boolean";
    case "vmixWords":
      return typeof value.key === "string" && Array.isArray(value.texts)
        && value.texts.every((text) => isRecord(text) && typeof text.name === "string" && typeof text.value === "string" && text.value.length <= 500);
    case "vmixStreaming":
    case "vmixRecording":
    case "vmixExternal":
      return typeof value.on === "boolean";
    case "exportReport":
      return typeof value.id === "string" && (value.format === "csv" || value.format === "pdf" || value.format === "print");
    case "deleteReport":
      return typeof value.id === "string";
    case "exportPeriod":
      return isRecord(value.period)
        && (value.period.kind === "month" || value.period.kind === "quarter" || value.period.kind === "year")
        && isInteger(value.period.year) && isInteger(value.period.index)
        && (value.planName === undefined || typeof value.planName === "string")
        && (value.format === "csv" || value.format === "pdf" || value.format === "print");
    case "disconnectPhone":
      return typeof value.id === "string" && value.id.length <= 32 && (value.newPin === undefined || typeof value.newPin === "boolean");
    case "removeLinkedApp":
      return typeof value.id === "string" && value.id.length <= 32;
    case "newLinkCode":
    case "cancelLinkCode":
    case "newPhonePin":
    case "identifyDisplays":
      return true;
    case "checkForUpdates":
    case "restartToUpdate":
      return true;
    case "tick":
      return true;
    default:
      return false;
  }
}

let controlWindow: BrowserWindow | null = null;
let stageWindow: BrowserWindow | null = null;
let monitorWindow: BrowserWindow | null = null;
let monitorShowing: MonitorStatus["showing"];
let placement: StagePlacement | null = null;
let state: RunState;
let currentPlan: Plan = defaultPlan;
let tickTimer: NodeJS.Timeout | null = null;
let hotPlugTimer: NodeJS.Timeout | null = null;
let plans: Plan[] = [defaultPlan];
let activePlanId = defaultPlan.id;
let settings: Settings = {
  timeUpStyle: "whole-screen",
  pulse: true,
  openAtLogin: true,
  trayOnClose: false,
  keepAwake: true,
  automaticUpdates: true,
  theme: "system",
  warnAtSeconds: 120,
  walkthroughSeen: false,
  flashTimeUp: true,
  itemNamesUppercase: true,
  wrapUpAtSeconds: 60,
  wrapUpText: "Please wrap up",
  clearMessageOnItemChange: true,
  dangerAtSeconds: 30,
  chime: "time-up",
  overtimeSign: "plus",
  phoneControl: false,
  linkedApps: false,
};
let webStatus: WebControlStatus = { enabled: false, running: false, urls: [], clients: 0 };
let linkServer: Pick<LinkStatus, "running" | "urls" | "error"> = { running: false, urls: [] };
let lastWebBroadcast = 0;
/** Local date on which the operator turned auto-start off ("Turn off auto-start today"). */
let autoStartSkippedOn: string | null = null;
let updateStatus: UpdateStatus = {
  state: "idle",
  portable: Boolean(process.env.PORTABLE_EXECUTABLE_DIR),
};
let updateCheckTimer: NodeJS.Timeout | null = null;
let downloadedUpdateVersion: string | undefined;
let updateRetryTimer: NodeJS.Timeout | null = null;
let store: JsonStore | null = null;
let tray: Tray | null = null;
let powerBlockerId: number | null = null;
let persistenceTimer: NodeJS.Timeout | null = null;

function getDisplaySnapshot(): DisplayInfo[] {
  const displays = screen.getAllDisplays().map((display) => ({
    id: display.id,
    bounds: display.bounds,
    isPrimary: display.id === screen.getPrimaryDisplay().id,
  }));

  if (process.env.SERVICE_TIMER_E2E_FORCE_DUAL === "1") {
    const second = displays[0]
      ? {
          id: 999,
          bounds: {
            x: displays[0].bounds.x + displays[0].bounds.width,
            y: displays[0].bounds.y,
            width: displays[0].bounds.width,
            height: displays[0].bounds.height,
          },
          isPrimary: false,
        }
      : undefined;
    return second ? [displays[0]!, second] : displays;
  }

  return displays;
}

function getDisplayStatus(): DisplayStatus {
  const displays = getDisplaySnapshot().map((display, index) => ({
    id: display.id,
    isPrimary: display.isPrimary,
    label: `Screen ${index + 1} · ${display.bounds.width}×${display.bounds.height}${display.isPrimary ? " (this laptop)" : ""}`,
  }));
  if (settings.stageOff) {
    const bounds = placement?.bounds;
    return { mode: "off", aspectRatio: bounds?.height ? bounds.width / bounds.height : 16 / 9, displays };
  }
  if (!placement || placement.mode === "single-monitor") {
    return { mode: "single-monitor", banner: STAGE_BANNER, aspectRatio: 16 / 9, displays };
  }
  const bounds = placement.bounds;
  return {
    mode: "stage-window",
    stageDisplayId: placement.activeDisplayId,
    aspectRatio: bounds && bounds.height ? bounds.width / bounds.height : 16 / 9,
    displays,
  };
}

function toAppState(now: number): AppState {
  return {
    now,
    view: deriveView(now),
    plan: currentPlan,
    display: getDisplayStatus(),
    plans,
    activePlanId,
    settings,
    update: { ...updateStatus, currentVersion: app.getVersion() },
    showWalkthrough: !settings.walkthroughSeen && timerOn() && process.env.NODE_ENV !== "test",
    reports: reportList,
    lastEndedReportId,
    vmix: vmixStatus(),
    monitor: { ...ndiMonitor.status(), showing: monitorShowing },
    web: { ...webStatus, pin: settings.phoneControl ? settings.phonePin : undefined, phones: webStatus.running ? webControl.phones() : [] },
    links: { ...linkServer, ...linkedApps.status() },
  };
}

function deriveView(now: number) {
  return derive(state, currentPlan, now, { defaultWarnSeconds: settings.warnAtSeconds, dangerSeconds: settings.dangerAtSeconds ?? 30 });
}

/** What the phone page needs: the live timer, never plans or settings. */
function phoneSnapshot(now = Date.now()) {
  const view = deriveView(now);
  const plannedStart = view.scheduleRows[0]?.scheduledStart ?? now;
  return {
    now,
    planName: currentPlan.name,
    status: view.status,
    paused: view.paused,
    timeLeftMs: view.timeLeftMs,
    colourBand: view.colourBand,
    flashTimeUp: settings.flashTimeUp !== false,
    uppercase: settings.itemNamesUppercase !== false,
    live: isLive(state),
    rows: view.scheduleRows.map((row) => ({
      index: row.index,
      title: row.item.title,
      minutes: row.item.minutes,
      scheduledStart: row.scheduledStart,
      actualStart: row.actualStart ?? null,
      status: row.status,
      skipped: row.skipped,
    })),
    undoAvailable: Boolean(state.undoReorder && state.undoReorder.expiresAt > now),
    hasRunChanges: view.hasRunChanges,
    current: view.current ? { title: view.current.title, minutes: view.current.minutes } : null,
    next: view.next ? { title: view.next.title, minutes: view.next.minutes } : null,
    blackout: view.blackout,
    message: view.message ?? null,
    banner: view.banner ?? null,
    plannedStart,
    plannedFinish: view.plannedFinish,
    projectedFinish: view.projectedFinish,
    untilStartMs: plannedStart - now,
    late: now - plannedStart > 60_000 && now < view.plannedFinish,
  };
}

const phonesOn = () => Boolean(settings.phoneControl) && timerOn();
const linksOn = () => Boolean(settings.linkedApps) && timerOn();

const linkedApps = createLinkedApps({
  isOn: linksOn,
  getSnapshot: () => linkSnapshot(state, currentPlan, Date.now()),
  save: (file) => store?.write("linked-apps.json", file),
  onChange: () => broadcastState(),
});

const webControl = createWebControl({
  phonesOn,
  handleLink: linkedApps.handle,
  getSnapshot: () => phoneSnapshot(),
  getPin: () => settings.phonePin ?? "",
  onCommand: (command) => {
    if (!isTimerCommand(command)) return false;
    applyTimerCommand(command as Command);
    return true;
  },
  onClientsChanged: (count) => {
    webStatus = { ...webStatus, clients: count };
    broadcastState();
  },
});

let webSync = Promise.resolve();

/**
 * Start or stop the web server to match the settings: it runs for phone control (FR-22),
 * linked apps or both. One at a time, or two quick switches could open two servers.
 */
function syncWebControl(): Promise<void> {
  webSync = webSync.then(applyWebSettings).catch((error: unknown) => console.error("Web server failed", error));
  return webSync;
}

async function applyWebSettings(): Promise<void> {
  if (!phonesOn()) webControl.endPhones();
  if (!linksOn()) linkedApps.disconnectAll();
  const off = { running: false, urls: [] };
  if (!(phonesOn() || linksOn()) || (process.env.NODE_ENV === "test" && process.env.SERVICE_TIMER_E2E_WEB !== "1")) {
    await webControl.stop();
    webStatus = { ...off, enabled: Boolean(settings.phoneControl), clients: 0 };
    linkServer = off;
    broadcastState();
    return;
  }
  if (phonesOn() && !settings.phonePin) {
    settings = { ...settings, phonePin: newPin() };
    store?.write("settings.json", settings);
  }
  try {
    const port = await webControl.start(DEFAULT_PHONE_PORT);
    const urls = lanAddresses().map((address) => `http://${address}:${port}`);
    const qrSvg = urls[0] ? await QRCode.toString(urls[0], { type: "svg", margin: 1, errorCorrectionLevel: "M" }) : undefined;
    const noNetwork = (who: string) => (urls.length ? undefined : `This laptop isn't on a Wi-Fi or wired network, so ${who} can't reach it.`);
    webStatus = phonesOn()
      ? { enabled: true, running: true, urls, qrSvg, clients: webControl.clientCount(), error: noNetwork("phones") }
      : { ...off, enabled: Boolean(settings.phoneControl), clients: 0 };
    linkServer = linksOn() ? { running: true, urls, error: noNetwork("other apps") } : off;
  } catch (error) {
    const reason = (error as Error).message;
    webStatus = { ...off, enabled: Boolean(settings.phoneControl), clients: 0, error: phonesOn() ? `Phone control couldn't start: ${reason}` : undefined };
    linkServer = { ...off, error: linksOn() ? `Linked apps couldn't start: ${reason}` : undefined };
  }
  broadcastState();
}

/** Apply a timer command from the control window or a phone. */
// ---------- Stream console (vMix) ----------

const DEFAULT_VMIX: VmixSettings = { enabled: false, url: DEFAULT_VMIX_URL, inputs: {} };

/** Which panes in the control window are playing real video from vMix right now. */
let vmixVideoPlaying = { live: false, preview: false };

/** Apps this computer uses. The timer is on unless switched off; the others are off unless switched on. */
const timerOn = () => settings.apps?.timer !== false;
/** The stage timer has a screen to itself: the timer is used, not switched off for screens, and one is connected. */
const stageShown = () => timerOn() && !settings.stageOff && placement?.mode === "stage-window";
const streamOn = () => settings.apps?.stream === true;
const monitorOn = () => settings.apps?.monitor === true;
const vmixSettings = () => settings.vmix ?? DEFAULT_VMIX;

/** Is vMix on this computer? Its own network address counts, as well as 127.0.0.1. */
function vmixIsHere(): boolean {
  try {
    const host = new URL(vmixSettings().url).hostname;
    return ["127.0.0.1", "localhost", "[::1]"].includes(host) || lanAddresses().includes(host);
  } catch {
    return false;
  }
}

// Tests can pretend vMix can be opened here; the test then starts its own mock.
const pretendLaunch = process.env.NODE_ENV === "test" && process.env.SERVICE_TIMER_E2E_FAKE_VMIX_LAUNCH === "1";
const canLaunchVmix = process.platform === "win32" || pretendLaunch;
const usualVmixProgram = process.platform === "win32" ? findVmixProgram() : pretendLaunch ? "C:\\Program Files (x86)\\vMix\\vMix64.exe" : undefined;

const vmixClient = createVmixClient({
  getUrl: () => vmixSettings().url,
  getInputs: (vmixState) => arrange(vmixState, vmixSettings().inputs),
  onChange: () => {
    vmixConsole.watch();
    // vMix opens over everything; once it's ready, bring the console back in front.
    if (vmixClient.connection().connected && vmixLauncher.arrived()) focusControlWindow();
    broadcastState();
  },
  canSnapshot: () => streamOn() && vmixIsHere(),
  // Panes playing real video don't need snapshots, which saves vMix the work.
  videoPlaying: () => vmixVideoPlaying,
  snapshotDir: join(app.getPath("temp"), `service-timer-vmix-${process.pid}`),
  makeThumb: async (path, width) => {
    const image = nativeImage.createFromPath(path);
    if (image.isEmpty()) return null;
    const small = image.getSize().width > width ? image.resize({ width, quality: "good" }) : image;
    return `data:image/jpeg;base64,${small.toJPEG(70).toString("base64")}`;
  },
});

const vmixConsole = createVmixConsole({
  client: vmixClient,
  arrange: (vmixState) => arrange(vmixState, vmixSettings().inputs),
  onChange: () => broadcastState(),
});

const vmixLauncher = createVmixLauncher({
  getFiles: vmixSettings,
  isConnected: () => vmixClient.refresh(true),
  isRunning: pretendLaunch ? async () => false : isVmixRunning,
  findProgram: () => usualVmixProgram,
  fileExists: existsSync,
  openPath: pretendLaunch ? async () => "" : (path) => shell.openPath(path),
  onChange: () => broadcastState(),
});

function openVmix(auto: boolean): void {
  const config = vmixSettings();
  if (!canLaunchVmix || !streamOn() || !config.enabled || !vmixIsHere() || (auto && !config.autoOpen)) return;
  void vmixLauncher.open(auto);
}

async function chooseVmixFile(file: "preset" | "program"): Promise<void> {
  if (!controlWindow) return;
  const { canceled, filePaths } = await dialog.showOpenDialog(controlWindow, {
    title: file === "preset" ? "Choose the vMix preset to open" : "Find vMix on this computer",
    properties: ["openFile"],
    filters: file === "preset" ? [{ name: "vMix presets", extensions: ["vmix"] }] : [{ name: "vMix", extensions: ["exe"] }],
  });
  const path = filePaths[0];
  if (canceled || !path) return;
  if (file === "program" && !/^vmix(64)?\.exe$/i.test(basename(path))) {
    dialog.showErrorBox("That isn't vMix", "Choose vMix64.exe, usually in Program Files (x86), vMix.");
    return;
  }
  saveVmixFile({ [file]: path });
}

function saveVmixFile(patch: Pick<VmixSettings, "preset" | "program">): void {
  settings = { ...settings, vmix: { ...vmixSettings(), ...patch } };
  store?.write("settings.json", settings);
  broadcastState();
}

/** Connect to vMix when the console is switched on (and reconnect if its address changes). */
function syncVmix(previousUrl?: string): void {
  const config = vmixSettings();
  if (!config.enabled || !(streamOn() || monitorOn())) {
    stopVmix();
    return;
  }
  if (previousUrl !== undefined && previousUrl !== config.url) stopVmix();
  vmixClient.start();
}

function stopVmix(): void {
  vmixClient.stop();
  vmixConsole.stop();
  vmixLauncher.stop();
}

// ---------- NDI Monitor ----------

const ndiMonitor = createNdiMonitor({
  receiverPath: join(__dirname, "ndi-receiver.js"),
  getFeeds: () => settings.monitor?.feeds ?? [],
  getExtraIPs: () => {
    const { enabled, url } = vmixSettings();
    const vmixComputer = enabled && !vmixIsHere() ? new URL(url).hostname : "";
    return [vmixComputer, process.env.SERVICE_TIMER_E2E_NDI_IPS ?? ""].filter(Boolean).join(",");
  },
  onChange: () => broadcastState(),
});

function syncMonitor(): void {
  if (!monitorOn()) {
    ndiMonitor.stop();
    closeFeed();
    return;
  }
  ndiMonitor.start();
  ndiMonitor.sync();
}

/** Fill a display with one feed, or with all of them. Esc closes it. */
function showFeed(source: string | undefined, displayId: number): void {
  const display = getDisplaySnapshot().find((candidate) => candidate.id === displayId);
  if (!display || !monitorOn()) return;
  // The stage timer always wins its own screen.
  if (stageShown() && placement?.activeDisplayId === displayId) return;
  closeFeed();
  monitorShowing = { source, displayId };
  const window = new BrowserWindow({
    ...display.bounds,
    show: false,
    frame: false,
    backgroundColor: "#000000",
    title: "Service Monitor",
    webPreferences: { preload: join(__dirname, "../preload/index.cjs"), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  monitorWindow = window;
  window.removeMenu();
  window.once("ready-to-show", () => {
    if (process.platform === "darwin") window.setSimpleFullScreen(true);
    else if (process.env.NODE_ENV !== "test") window.setFullScreen(true);
    window.show();
  });
  window.webContents.on("did-finish-load", () => broadcastState());
  window.on("closed", () => {
    if (monitorWindow !== window) return;
    monitorWindow = null;
    monitorShowing = undefined;
    broadcastState();
  });
  if (process.env.ELECTRON_RENDERER_URL) void window.loadURL(`${process.env.ELECTRON_RENDERER_URL}/monitor.html`);
  else void window.loadFile(join(__dirname, "../renderer/monitor.html"));
}

function closeFeed(): void {
  const window = monitorWindow;
  monitorWindow = null;
  monitorShowing = undefined;
  if (window && !window.isDestroyed()) window.destroy();
}

function vmixStatus(): VmixStatus {
  const config = vmixSettings();
  const connection = vmixClient.connection();
  const inputs = connection.state ? arrange(connection.state, config.inputs) : [];
  return {
    enabled: config.enabled,
    url: config.url,
    connected: connection.connected,
    error: connection.error,
    state: connection.state,
    inputs,
    strays: connection.state ? strayOverlays(connection.state, inputs) : [],
    thumbs: vmixClient.thumbVersions(),
    pictures: vmixIsHere(),
    problem: vmixConsole.problem(),
    streamAlert: vmixConsole.streamAlert(),
    launch: {
      possible: canLaunchVmix && vmixIsHere(),
      opening: vmixLauncher.opening(),
      problem: vmixLauncher.problem(),
      program: config.program ?? usualVmixProgram,
    },
  };
}

function isVmixCommand(command: TimerCommand): command is VmixCommand {
  return command.type.startsWith("vmix");
}

// ---------- Service reports ----------

/** The service being recorded now, if any. Saved to reports/<id>.json after every change. */
let serviceRecord: ServiceRecord | null = null;
let reportList: ReportListEntry[] = [];
/** The last service to end, so the control window can offer its report. */
let lastEndedReportId: string | undefined;

const reportFile = (id: string) => `reports/${id.replace(/[^a-zA-Z0-9_-]/g, "_")}.json`;

function readAllReports(): ServiceRecord[] {
  try {
    return readdirSync(join(app.getPath("userData"), "reports"))
      .filter((name) => name.endsWith(".json"))
      .map((name) => store?.read<ServiceRecord | null>(`reports/${name}`, null))
      .filter((record): record is ServiceRecord => Boolean(record && record.version === 1 && record.id));
  } catch {
    return [];
  }
}

function refreshReportList(records = readAllReports()): void {
  reportList = records.map(listEntry).sort((a, b) => b.startedAt - a.startedAt);
}

/** Note what just happened in the record of the current service. */
function recordChange(before: RunState, now: number, cause: Cause): void {
  const next = observe(serviceRecord, before, state, currentPlan, now, cause);
  if (next === serviceRecord || !next) return;
  store?.write(reportFile(next.id), next);
  const entry = listEntry(next);
  reportList = [entry, ...reportList.filter((item) => item.id !== next.id)].sort((a, b) => b.startedAt - a.startedAt);
  if (next.endedAt !== undefined) {
    serviceRecord = null;
    if (!entry.test) lastEndedReportId = next.id;
  } else {
    serviceRecord = next;
  }
}

/** On start-up: carry on recording a service that was running, and close any left open. */
function loadReports(): void {
  const records = readAllReports();
  for (const record of records) {
    if (record.endedAt !== undefined) continue;
    if (isLive(state) && record.runDate === state.runDate && record.planId === state.planId && !serviceRecord) {
      serviceRecord = record;
      continue;
    }
    const lastSeen = Math.max(record.startedAt, ...record.timeline.map((entry) => entry.at), ...record.items.flatMap((item) => item.runs.map((run) => run.to ?? run.from)));
    const closed: ServiceRecord = {
      ...record,
      endedAt: lastSeen,
      ending: "stopped",
      pausedSince: undefined,
      items: record.items.map((item) => ({ ...item, runs: item.runs.map((run) => ({ ...run, to: run.to ?? lastSeen })) })),
      timeline: [...record.timeline, { at: lastSeen, text: "The timer was closed before the service ended", by: "timer" }],
    };
    store?.write(reportFile(record.id), closed);
    Object.assign(record, closed);
  }
  refreshReportList(records);
}

function saveDialog(options: Electron.SaveDialogOptions) {
  return controlWindow && !controlWindow.isDestroyed() ? dialog.showSaveDialog(controlWindow, options) : dialog.showSaveDialog(options);
}

async function exportReport(id: string, format: "csv" | "pdf" | "print"): Promise<void> {
  const record = store?.read<ServiceRecord | null>(reportFile(id), null);
  if (!record) return;
  const summary = summarise(record);
  const name = `${record.planName} ${record.runDate}`.replace(/[^a-zA-Z0-9 _-]/g, "").trim();
  await saveReport(name, format, toHtml(summary), () => toCsv(summary));
}

/** Records whose service date is in the range (inclusive). */
function recordsBetween(from: string, to: string): ServiceRecord[] {
  return readAllReports().filter((record) => record.runDate >= from && record.runDate <= to);
}

async function exportPeriod(period: Period, planName: string | undefined, format: "csv" | "pdf" | "print"): Promise<void> {
  const { from, to } = periodRange(period);
  const records = recordsBetween(from, to);
  const summary = summarisePeriod(records, period, planName);
  const name = `Service report ${summary.label}${planName ? ` ${planName}` : ""}`.replace(/[^a-zA-Z0-9 _-]/g, "").replace(/\s+/g, " ").trim();
  await saveReport(name, format, periodHtml(summary), () => periodCsv(records, summary));
}

/** Save a report as CSV or PDF (asking where), or print it. */
async function saveReport(name: string, format: "csv" | "pdf" | "print", html: string, csv: () => string): Promise<void> {
  if (format === "csv") {
    const result = await saveDialog({ title: "Save report as CSV", defaultPath: `${name}.csv`, filters: [{ name: "CSV", extensions: ["csv"] }] });
    if (!result.canceled && result.filePath) await writeFile(result.filePath, csv(), "utf8");
    return;
  }
  const page = new BrowserWindow({ show: false, webPreferences: { sandbox: true, javascript: false } });
  try {
    await page.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    if (format === "print") {
      await new Promise<void>((resolve) => page.webContents.print({ silent: false, printBackground: true }, () => resolve()));
      return;
    }
    const pdf = await page.webContents.printToPDF({ pageSize: "A4", printBackground: true });
    const result = await saveDialog({ title: "Save report as PDF", defaultPath: `${name}.pdf`, filters: [{ name: "PDF", extensions: ["pdf"] }] });
    if (!result.canceled && result.filePath) await writeFile(result.filePath, pdf);
  } finally {
    if (!page.isDestroyed()) page.destroy();
  }
}

/** Stage message rules (wrap-up near the end, clear on a new item), applied after every change. */
function withMessageRules(previous: RunState, now: number): void {
  state = applyMessageRules(previous, state, currentPlan, now, {
    wrapUpAtSeconds: settings.wrapUpAtSeconds ?? 60,
    wrapUpText: settings.wrapUpText ?? "Please wrap up",
    clearOnItemChange: settings.clearMessageOnItemChange !== false,
  });
}

function applyTimerCommand(command: Command): void {
  const now = Date.now();
  const previous = state;
  state = reduce(state, command, now, currentPlan);
  withMessageRules(previous, now);
  afterRunChange(previous, now, { source: "phone", command });
  persistRunState();
  updatePowerBlocker();
  broadcastState(now);
}

/** A window can close between ticks (stage unplugged, app quitting); never send to a dead one. */
function sendTo(win: BrowserWindow | null | undefined, payload: unknown): void {
  if (!win || win.isDestroyed() || win.webContents.isDestroyed() || win.webContents.isCrashed()) return;
  try {
    win.webContents.send("state", payload);
  } catch {
    // The frame was torn down mid-send; the next tick goes to whatever window replaces it.
  }
}

let menuKey = "";

/** About box: the Mac has its own panel; Windows gets a simple dialog with the logo. */
function showAbout(): void {
  const detail = `Version ${app.getVersion()}\nA stage countdown timer for church services.\nRCCG City of God For All Nations, Stirling.\n\nNDI® is a registered trademark of Vizrt NDI AB. https://ndi.video`;
  if (process.platform === "darwin") {
    app.setAboutPanelOptions({ applicationName: "Service Timer", applicationVersion: app.getVersion(), copyright: "RCCG City of God For All Nations, Stirling\nNDI® is a registered trademark of Vizrt NDI AB. ndi.video" });
    app.showAboutPanel();
    return;
  }
  const icon = nativeImage.createFromPath(join(app.isPackaged ? process.resourcesPath : join(app.getAppPath(), "build"), app.isPackaged ? "tray.ico" : "icon.png"));
  void dialog.showMessageBox({ type: "info", title: "About Service Timer", message: "Service Timer", detail, icon, buttons: ["OK"] });
}

function sendMenuAction(action: MenuAction): void {
  focusControlWindow();
  if (!controlWindow || controlWindow.isDestroyed()) return;
  if (action === "importPlans") {
    // A file picker needs a click inside the page, so the menu opens it here and passes the text on.
    const window = controlWindow;
    void dialog.showOpenDialog(window, {
      title: "Import a plan, backup or running order",
      properties: ["openFile"],
      filters: [{ name: "Plans and running orders", extensions: ["json", "csv", "txt"] }],
    }).then(async ({ canceled, filePaths }) => {
      const path = filePaths[0];
      if (canceled || !path || window.isDestroyed()) return;
      const text = await readFile(path, "utf8");
      if (text.length > 2_000_000) return;
      window.webContents.send("menu", "importFile", { name: basename(path), text });
    }).catch((error: unknown) => console.error("Import failed", error));
    return;
  }
  controlWindow.webContents.send("menu", action);
}

/** Rebuild the menu bar only when something it shows has changed (labels, ticks, screens). */
function refreshMenu(now = Date.now()): void {
  const view = deriveView(now);
  const displays = getDisplayStatus().displays;
  const live = isLive(state);
  const key = JSON.stringify([state.status, live, view.blackout, Boolean(view.message), settings.theme, settings.stageDisplayId, displays.map((d) => [d.id, d.label]), updateStatus.portable, settings]);
  if (key === menuKey) return;
  menuKey = key;
  Menu.setApplicationMenu(Menu.buildFromTemplate(menuTemplate({
    platform: process.platform,
    appName: "Service Timer",
    isDev: !app.isPackaged,
    status: state.status,
    live,
    blackout: Boolean(view.blackout),
    hasMessage: Boolean(view.message),
    settings,
    displays,
    canUpdate: app.isPackaged && !updateStatus.portable,
    apps: { timer: timerOn(), stream: streamOn() },
    command: (command) => handleCommand(command),
    ui: sendMenuAction,
    about: showAbout,
    openLink: (url) => void shell.openExternal(url),
  })));
}

function broadcastState(now = Date.now()): void {
  refreshMenu(now);
  const payload = toAppState(now);
  sendTo(controlWindow, payload);
  sendTo(stageWindow, payload);
  sendTo(monitorWindow, payload);
  // Phones get two updates a second, plus one straight after any change.
  if (now - lastWebBroadcast >= 450) {
    lastWebBroadcast = now;
    webControl.broadcast();
  }
  // Linked apps are told of every change at once, and otherwise by their own heartbeat.
  linkedApps.publish();
}

function persistRunState(): void {
  try {
    store?.write("run-state.json", state);
  } catch (error) {
    console.error("Could not save run state", error);
  }
}

/**
 * Pick today's plan and arm it. Only a plan that applies today (one-off date or matching
 * recurring day) can auto-start; on other days the timer stays idle (FR-18).
 */
/** A plan picked with "Set as active plan" for today, which beats the automatic choice until tomorrow. */
let chosenForToday: { planId: string; date: string } | null = null;

function scheduledOn(plan: Plan, date: Date): boolean {
  return plan.kind === "oneOff" ? plan.date === localDateString(date) : plan.days.includes(date.getDay());
}

function armForToday(now = Date.now()): void {
  const date = new Date(now);
  const today = localDateString(date);
  // A computer that doesn't use the timer never starts a service by itself.
  if (!timerOn()) {
    currentPlan = plans.find((plan) => plan.id === activePlanId) ?? plans[0] ?? defaultPlan;
    state = createIdleState(currentPlan, today);
    return;
  }
  const chosen = chosenForToday?.date === today ? plans.find((plan) => plan.id === chosenForToday!.planId) : undefined;
  if (chosen) {
    currentPlan = chosen;
    // Wait for its start only if it is due later today; a picked plan never starts by surprise.
    const due = chosen.autoStart && scheduledOn(chosen, date) && autoStartSkippedOn !== today && now < planStartMs(chosen, today);
    state = due ? createWaitingState(chosen, today) : createIdleState(chosen, today);
    return;
  }
  const todays = chooseTodaysPlan(plans, date, activePlanId);
  currentPlan = todays ?? plans.find((plan) => plan.id === activePlanId) ?? plans[0] ?? defaultPlan;
  state = todays?.autoStart && autoStartSkippedOn !== today
    ? reduce(createWaitingState(todays, today), { type: "tick" }, now, todays)
    : createIdleState(currentPlan, today);
}

function updatePowerBlocker(): void {
  const now = Date.now();
  const startSoon = state.status === "waiting"
    && planStartMs(currentPlan, state.runDate) + state.shiftMs - now <= 30 * 60_000;
  const active = settings.keepAwake !== false && (isLive(state) || startSoon);
  if (active && powerBlockerId === null) {
    powerBlockerId = powerSaveBlocker.start("prevent-display-sleep");
  } else if (!active && powerBlockerId !== null) {
    powerSaveBlocker.stop(powerBlockerId);
    powerBlockerId = null;
  }
}

function focusControlWindow(): void {
  if (!controlWindow) return;
  if (controlWindow.isMinimized()) controlWindow.restore();
  if (!controlWindow.isVisible()) controlWindow.show();
  controlWindow.focus();
}

function applyStageWindowMode(targetWindow: BrowserWindow): void {
  // No stage screen on a computer that doesn't use the timer (it might be feeding vMix outputs).
  if (!stageShown() || !placement?.bounds) {
    if (process.platform === "darwin" && targetWindow.isSimpleFullScreen()) {
      targetWindow.setSimpleFullScreen(false);
      void app.dock?.show();
    }
    targetWindow.hide();
    return;
  }

  if (process.env.NODE_ENV === "test") {
    targetWindow.setFullScreen(false);
    targetWindow.setBounds({
      x: Math.max(placement.bounds.x, 0),
      y: Math.max(placement.bounds.y, 0),
      width: Math.min(placement.bounds.width, 800),
      height: Math.min(placement.bounds.height, 600),
    });
    targetWindow.show();
    return;
  }

  if (process.platform !== "darwin" && targetWindow.isFullScreen()) targetWindow.setFullScreen(false);
  targetWindow.setBounds(placement.bounds);
  targetWindow.setAlwaysOnTop(true, "screen-saver");

  if (process.platform === "darwin") {
    app.dock?.hide();
    targetWindow.setSimpleFullScreen(true);
  } else {
    targetWindow.setFullScreen(true);
  }

  if (!targetWindow.isVisible()) targetWindow.show();
}

function updatePlacement(): void {
  const displays = getDisplaySnapshot();
  placement = chooseStagePlacement(displays, settings.stageDisplayId ?? placement?.preferredDisplayId);
  const onStage = stageShown() && placement.activeDisplayId === monitorShowing?.displayId;
  if (monitorShowing && (onStage || !displays.some((display) => display.id === monitorShowing?.displayId))) closeFeed();
  if (!stageWindow) return;
  applyStageWindowMode(stageWindow);
  broadcastState();
}

function schedulePlacementRefresh(): void {
  if (hotPlugTimer) clearTimeout(hotPlugTimer);
  hotPlugTimer = setTimeout(() => {
    updatePlacement();
  }, 200);
}

function createControlWindow(): BrowserWindow {
  const window = new BrowserWindow({
    width: 1366,
    height: 720,
    minWidth: 1200,
    minHeight: 680,
    // Windows: keep the menu bar visible so File, Timer and Help are easy to find.
    autoHideMenuBar: false,
    webPreferences: {
      preload: join(__dirname, "../preload/index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      // The control window plays the time up chime without a click first.
      autoplayPolicy: "no-user-gesture-required",
    },
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    void window.loadURL(`${process.env.ELECTRON_RENDERER_URL}/control.html`);
  } else {
    void window.loadFile(join(__dirname, "../renderer/control.html"));
  }

  window.on("closed", () => {
    controlWindow = null;
    closeFeed();
    // Closing the control window always closes the stage window too (EXE-9).
    if (process.env.NODE_ENV !== "test") app.quit();
  });

  window.on("close", (event) => {
    if (process.env.NODE_ENV === "test") return;
    if (settings.trayOnClose && state.status !== "running" && state.status !== "paused") {
      event.preventDefault();
      createTray();
      window.hide();
      return;
    }
    if (state.status === "running" || state.status === "paused") {
      event.preventDefault();
      void dialog.showMessageBox(window, {
        type: "warning",
        buttons: ["Stop timer and close", "Cancel"],
        defaultId: 1,
        cancelId: 1,
        title: "Close Service Timer?",
        message: "Stop the timer and close?",
      }).then((result) => {
        if (result.response === 0) {
          state = { ...state, status: "finished" };
          persistRunState();
          app.quit();
        }
      });
    }
  });

  window.webContents.on("did-finish-load", () => {
    broadcastState();
  });

  return window;
}

function createStageWindow(): BrowserWindow {
  const window = new BrowserWindow({
    show: false,
    frame: false,
    skipTaskbar: true,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, "../preload/index.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (process.env.ELECTRON_RENDERER_URL) {
    void window.loadURL(`${process.env.ELECTRON_RENDERER_URL}/stage.html`);
  } else {
    void window.loadFile(join(__dirname, "../renderer/stage.html"));
  }
  // The stage never shows a menu bar, even on Windows.
  window.removeMenu();

  window.webContents.on("did-finish-load", () => {
    applyStageWindowMode(window);
    broadcastState();
  });

  window.on("closed", () => {
    stageWindow = null;
  });

  return window;
}

function startTickLoop(): void {
  if (tickTimer) clearInterval(tickTimer);
  tickTimer = setInterval(() => {
    try {
      const now = Date.now();
      // A new day: re-pick and re-arm today's plan unless a run is still going (FR-18).
      if (state.runDate !== localDateString(new Date(now)) && !isLive(state)) {
        armForToday(now);
        persistRunState();
      }
      const before = state;
      state = reduce(state, { type: "tick" }, now, currentPlan);
      withMessageRules(before, now);
      afterRunChange(before, now, { source: "timer", command: { type: "tick" } });
      if (state.status !== before.status || state.message !== before.message) persistRunState();
      updatePowerBlocker();
      broadcastState(now);
    } catch (error) {
      console.error("Tick failed", error);
    }
  }, TICK_MS);
}

function identifyDisplays(): void {
  screen.getAllDisplays().forEach((display, index) => {
    const overlay = new BrowserWindow({
      x: display.bounds.x,
      y: display.bounds.y,
      width: display.bounds.width,
      height: display.bounds.height,
      frame: false,
      transparent: true,
      alwaysOnTop: true,
      skipTaskbar: true,
      focusable: false,
      show: false,
    });
    overlay.setIgnoreMouseEvents(true);
    void overlay.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(`
      <html>
        <body style="margin:0;background:rgba(24,24,27,.72);display:grid;place-items:center;">
          <div style="width:180px;height:180px;border-radius:24px;background:#ef4444;color:white;display:grid;place-items:center;font:700 96px sans-serif;">${index + 1}</div>
        </body>
      </html>
    `)}`);
    overlay.show();
    setTimeout(() => {
      if (!overlay.isDestroyed()) overlay.close();
    }, 2500);
  });
}

function checkForUpdates(): void {
  if (updateStatus.portable) return;
  if (!settings.automaticUpdates && updateStatus.state !== "idle") return;
  const msUntilStart = state.status === "waiting" ? planStartMs(currentPlan, state.runDate) + state.shiftMs - Date.now() : 0;
  if (!canCheckForUpdates(state.status, msUntilStart)) return;
  updateStatus = { ...updateStatus, state: "checking", message: undefined };
  broadcastState();
  void autoUpdater().checkForUpdates();
}

function setupUpdater(): void {
  autoUpdater().autoDownload = true;
  autoUpdater().autoInstallOnAppQuit = false;
  autoUpdater().on("checking-for-update", () => {
    updateStatus = { ...updateStatus, state: "checking" };
    broadcastState();
  });
  autoUpdater().on("update-available", (info) => {
    updateStatus = { ...updateStatus, state: "downloading", version: info.version };
    broadcastState();
  });
  autoUpdater().on("update-not-available", () => {
    updateStatus = { ...updateStatus, state: "idle", message: "No updates available" };
    broadcastState();
  });
  autoUpdater().on("update-downloaded", (event) => {
    downloadedUpdateVersion = event.version;
    updateStatus = { ...updateStatus, state: "ready", version: event.version };
    broadcastState();
  });
  autoUpdater().on("error", (error) => {
    updateStatus = { ...updateStatus, state: "error", message: error.message };
    broadcastState();
    // A new release can take a few minutes to get its files; try again soon rather than in 6 hours.
    if (updateRetryTimer) clearTimeout(updateRetryTimer);
    updateRetryTimer = setTimeout(() => {
      updateRetryTimer = null;
      if (settings.automaticUpdates) checkForUpdates();
    }, UPDATE_RETRY_MS);
  });

  // Tests only: pretend an update has downloaded, to check what the window shows.
  if (process.env.NODE_ENV === "test" && process.env.SERVICE_TIMER_E2E_UPDATE_READY) {
    downloadedUpdateVersion = process.env.SERVICE_TIMER_E2E_UPDATE_READY;
    updateStatus = { ...updateStatus, state: "ready", version: downloadedUpdateVersion };
  }
  if (app.isPackaged && !updateStatus.portable && settings.automaticUpdates) {
    checkForUpdates();
  }
  if (!updateStatus.portable) {
    updateCheckTimer = setInterval(() => {
      if (settings.automaticUpdates) checkForUpdates();
    }, UPDATE_CHECK_INTERVAL_MS);
  }
}

function restartToUpdate(): void {
  if (!downloadedUpdateVersion || !canInstallUpdate(state.status)) return;
  // Install quietly, then open Service Timer again.
  autoUpdater().quitAndInstall(true, true);
}

/** After any change to the run: keep the service record, and look for updates once a service ends. */
function afterRunChange(before: RunState, now: number, cause: Cause): void {
  recordChange(before, now, cause);
  if (isLive(before) && !isLive(state) && app.isPackaged && !updateStatus.portable && settings.automaticUpdates) {
    setTimeout(checkForUpdates, 30_000);
  }
}

function registerIpc(): void {
  ipcMain.on("command", (_, payload: unknown) => handleCommand(payload));
  ipcMain.on("monitor:pictures", (event) => ndiMonitor.connect(event.sender));
  ipcMain.on("vmix:video", (_, live: unknown, preview: unknown) => {
    vmixVideoPlaying = { live: live === true, preview: preview === true };
  });
  ipcMain.handle("reports:between", (_, from: unknown, to: unknown) => (
    typeof from === "string" && typeof to === "string" ? recordsBetween(from, to) : []
  ));
  ipcMain.handle("vmix:thumb", (_, key: unknown) => (typeof key === "string" ? vmixClient.thumb(key) : null));
  ipcMain.handle("report:get", (_, id: unknown) => (typeof id === "string" ? store?.read<ServiceRecord | null>(reportFile(id), null) ?? null : null));
}

/** Apply a command from the control window or the menu bar. */
function handleCommand(payload: unknown): void {
  if (!isTimerCommand(payload)) return;
  // The Stream console talks to vMix, not to the timer.
  if (isVmixCommand(payload)) {
    void vmixConsole.run(payload);
    return;
  }

  try {
    const now = Date.now();
    const previous = state;
    if (payload.type === "identifyDisplays") {
      identifyDisplays();
    } else if (payload.type === "openVmix") {
      openVmix(payload.auto);
    } else if (payload.type === "chooseVmixFile") {
      void chooseVmixFile(payload.file).catch((error: unknown) => console.error("Choosing a vMix file failed", error));
    } else if (payload.type === "clearVmixPreset") {
      saveVmixFile({ preset: undefined });
    } else if (payload.type === "dismissStreamAlert") {
      vmixConsole.dismissStreamAlert();
    } else if (payload.type === "dismissStoppedFeeds") {
      ndiMonitor.dismiss();
    } else if (payload.type === "showFeed") {
      showFeed(payload.source, payload.displayId);
    } else if (payload.type === "closeFeed") {
      closeFeed();
    } else if (payload.type === "openNdiSite") {
      void shell.openExternal("https://ndi.video/");
    } else if (payload.type === "savePlans") {
      if (!payload.plans.length) return;
      plans = payload.plans;
      const previousActiveId = activePlanId;
      activePlanId = plans.some((plan) => plan.id === payload.activePlanId) ? payload.activePlanId : plans[0]!.id;
      // "Set as active plan" with nothing running: show that plan now, even after a finished service.
      const pickedPlan = activePlanId !== previousActiveId && !isLive(state);
      if (pickedPlan) chosenForToday = { planId: activePlanId, date: localDateString(new Date(now)) };
      store?.write("plans.json", { plans, activePlanId });
      if (isLive(state)) {
        // A live run keeps its own plan; edits to that plan apply live (FR-13).
        const running = plans.find((plan) => plan.id === state.planId);
        if (running) {
          const previous = currentPlan;
          currentPlan = running;
          state = reduce(state, { type: "editPlan", plan: running }, now, previous);
        }
      } else if (state.status === "finished" && !pickedPlan) {
        currentPlan = plans.find((plan) => plan.id === state.planId) ?? currentPlan;
      } else {
        armForToday(now);
      }
    } else if (payload.type === "saveSettings") {
      const phoneWasOn = phonesOn();
      const linksWereOn = linksOn();
      const timerWasOn = timerOn();
      const vmixUrlBefore = vmixSettings().url;
      // The PIN and the files that open vMix are managed here, not by the control window.
      const { preset, program } = vmixSettings();
      settings = {
        ...payload.settings,
        phonePin: settings.phonePin,
        vmix: payload.settings.vmix && { ...payload.settings.vmix, preset, program },
      };
      syncVmix(vmixUrlBefore);
      syncMonitor();
      app.setLoginItemSettings({ openAtLogin: settings.openAtLogin });
      store?.write("settings.json", settings);
      updatePlacement();
      if (phoneWasOn !== phonesOn() || linksWereOn !== linksOn()) void syncWebControl();
      // Switching the timer on or off for this computer: re-arm today (never mid-service).
      if (timerWasOn !== timerOn() && !isLive(state)) armForToday(now);
    } else if (payload.type === "newLinkCode") {
      linkedApps.newCode();
    } else if (payload.type === "cancelLinkCode") {
      linkedApps.cancelCode();
    } else if (payload.type === "removeLinkedApp") {
      linkedApps.remove(payload.id);
    } else if (payload.type === "newPhonePin") {
      settings = { ...settings, phonePin: newPin() };
      store?.write("settings.json", settings);
      webControl.signOutAll();
    } else if (payload.type === "exportReport") {
      void exportReport(payload.id, payload.format).catch((error: unknown) => console.error("Report export failed", error));
    } else if (payload.type === "exportPeriod") {
      void exportPeriod(payload.period, payload.planName, payload.format).catch((error: unknown) => console.error("Report export failed", error));
    } else if (payload.type === "deleteReport") {
      if (payload.id !== serviceRecord?.id) {
        try {
          unlinkSync(join(app.getPath("userData"), reportFile(payload.id)));
        } catch {
          // Already gone.
        }
        reportList = reportList.filter((entry) => entry.id !== payload.id);
        if (lastEndedReportId === payload.id) lastEndedReportId = undefined;
      }
    } else if (payload.type === "disconnectPhone") {
      webControl.disconnect(payload.id);
      if (payload.newPin) {
        settings = { ...settings, phonePin: newPin() };
        store?.write("settings.json", settings);
        webControl.signOutAll();
      }
      broadcastState();
    } else if (payload.type === "skipAutoStartToday") {
      if (state.status === "waiting") {
        autoStartSkippedOn = state.runDate;
        state = { ...state, status: "idle" };
      }
    } else if (payload.type === "checkForUpdates") {
      checkForUpdates();
    } else if (payload.type === "restartToUpdate") {
      restartToUpdate();
    } else {
      state = reduce(state, payload, now, currentPlan);
    }
    withMessageRules(previous, now);
    afterRunChange(previous, now, { source: "laptop", command: payload as Command });
    lastWebBroadcast = 0;
    persistRunState();
    updatePowerBlocker();
    broadcastState(now);
  } catch (error) {
    console.error("Ignoring invalid timer command", error);
  }
}

function registerDisplayListeners(): void {
  screen.on("display-added", schedulePlacementRefresh);
  screen.on("display-removed", schedulePlacementRefresh);
  screen.on("display-metrics-changed", schedulePlacementRefresh);
}

function createWindows(): void {
  controlWindow = createControlWindow();
  stageWindow = createStageWindow();
  updatePlacement();
}

function createTray(): void {
  if (tray) return;
  // Windows wants an .ico; a Mac wants a black "Template" image it can tint for light and dark menu bars.
  const iconFile = process.platform === "win32" ? "tray.ico" : process.platform === "darwin" ? "trayTemplate.png" : "trayTemplate@2x.png";
  const trayIcon = nativeImage.createFromPath(join(app.isPackaged ? process.resourcesPath : join(app.getAppPath(), "resources"), iconFile));
  if (process.platform === "darwin") trayIcon.setTemplateImage(true);
  tray = new Tray(trayIcon);
  const menu = Menu.buildFromTemplate([
    { label: "Show Service Timer", click: () => focusControlWindow() },
    { label: "Quit", click: () => app.quit() },
  ]);
  tray.setToolTip("Service Timer");
  tray.setContextMenu(menu);
  tray.on("click", () => focusControlWindow());
}

function loadPersistentData(): void {
  store = createJsonStore(app.getPath("userData"));
  const planFile = store.read<{ plans?: unknown; activePlanId?: unknown } | null>("plans.json", null);
  const savedPlans = Array.isArray(planFile?.plans) ? planFile.plans.filter(isPlan) : [];
  if (planFile && Array.isArray(planFile.plans) && savedPlans.length !== planFile.plans.length) {
    console.error(`Ignored ${planFile.plans.length - savedPlans.length} invalid plan(s) in plans.json`);
  }
  if (savedPlans.length) plans = savedPlans;
  activePlanId = typeof planFile?.activePlanId === "string" && plans.some((plan) => plan.id === planFile.activePlanId)
    ? planFile.activePlanId
    : plans[0]!.id;

  const savedSettings = store.read<Partial<Settings> | null>("settings.json", null);
  const merged = { ...settings, ...(savedSettings ?? {}) };
  if (isSettings(merged)) settings = merged;
  linkedApps.load(store.read<unknown>("linked-apps.json", null));
  app.setLoginItemSettings({ openAtLogin: settings.openAtLogin });

  const now = Date.now();
  const saved = store.read<RunState | null>("run-state.json", null);
  const savedPlan = saved ? plans.find((plan) => plan.id === saved.planId) : undefined;
  if (
    process.env.NODE_ENV !== "test"
    && saved && savedPlan
    && saved.runDate === localDateString(new Date(now))
    && (saved.status === "running" || saved.status === "paused")
  ) {
    // Crash or reboot mid-service: carry on where the service should be now (EXE-8).
    currentPlan = savedPlan;
    state = { ...saved, banner: "Recovered after a restart. The timer carried on from where it was.", bannerAction: undefined };
  } else {
    armForToday(now);
  }
  persistRunState();
  loadReports();
}

// Tests play Chromium's pretend camera instead of vMix's webcam.
if (process.env.NODE_ENV === "test" && process.env.SERVICE_TIMER_E2E_FAKE_CAMERA === "1") {
  app.commandLine.appendSwitch("use-fake-device-for-media-stream");
  app.commandLine.appendSwitch("use-fake-ui-for-media-stream");
}

const singleInstanceLock = app.requestSingleInstanceLock();

if (!singleInstanceLock) {
  app.quit();
} else {
  app.on("second-instance", () => {
    focusControlWindow();
  });

  app.whenReady().then(() => {
    loadPersistentData();

    registerIpc();
    registerDisplayListeners();
    createWindows();
    startTickLoop();
    void syncWebControl();
    syncVmix();
    syncMonitor();
    updatePowerBlocker();
    setupUpdater();
    persistenceTimer = setInterval(persistRunState, 5_000);

    app.on("activate", () => {
      if (BrowserWindow.getAllWindows().length === 0) {
        createWindows();
        broadcastState();
      }
    });
  });
}

app.on("window-all-closed", () => {
  linkedApps.disconnectAll();
  void webControl.stop();
  if (tickTimer) clearInterval(tickTimer);
  if (hotPlugTimer) clearTimeout(hotPlugTimer);
  if (updateCheckTimer) clearInterval(updateCheckTimer);
  if (updateRetryTimer) clearTimeout(updateRetryTimer);
  stopVmix();
  ndiMonitor.stop();
  if (persistenceTimer) clearInterval(persistenceTimer);
  persistRunState();
  if (powerBlockerId !== null) {
    powerSaveBlocker.stop(powerBlockerId);
    powerBlockerId = null;
  }
  app.quit();
});

app.on("before-quit", () => {
  // Closing the app with an update downloaded and no service running installs it quietly,
  // without opening the app again.
  if (downloadedUpdateVersion && canInstallUpdate(state.status)) {
    autoUpdater().quitAndInstall(true, false);
  }
});
