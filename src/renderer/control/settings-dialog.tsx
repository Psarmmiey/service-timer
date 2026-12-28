import { Bell, HelpCircle, LayoutGrid, Link2, Monitor, Moon, Power, Radio, RefreshCw, Smartphone, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import type { AppName, AppState, LinkedAppInfo, PhoneInfo, Settings } from "../../shared/ipc";
import { tidyVmixUrl, type VmixSettings } from "../../shared/vmix";
import { formatClock } from "../shared/format";
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  Input,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Switch,
  ToggleGroup,
  ToggleGroupItem,
} from "../shared/ui";
import { playChime } from "./chime";
import { isLiveView, send } from "./common";

/** Text that saves when you leave the box or press Enter, not on every key. */
function WordingInput({ value, onCommit }: { value: string; onCommit: (value: string) => void }) {
  const [draft, setDraft] = useState(value);
  useEffect(() => setDraft(value), [value]);
  const commit = () => {
    const next = draft.trim().slice(0, 80);
    if (next && next !== value) onCommit(next);
    else setDraft(value);
  };
  return (
    <Input
      aria-label="Wrap-up wording"
      className="w-[220px]"
      maxLength={80}
      value={draft}
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => { if (event.key === "Enter") commit(); }}
    />
  );
}

export type Section = "apps" | "stream" | "stage" | "alerts" | "phone" | "links" | "appearance" | "startup" | "updates" | "help";

/** One signed-in phone, with an inline check before disconnecting it. */
function PhoneRow({ phone, now }: { phone: PhoneInfo; now: number }) {
  const [confirming, setConfirming] = useState(false);
  const away = Math.max(0, Math.round((now - phone.lastSeenAt) / 60_000));
  return (
    <li className="rounded-lg border border-zinc-200 px-3 py-2.5" data-phone={phone.name}>
      <div className="flex items-center gap-3">
        <span className={`size-2.5 shrink-0 rounded-full ${phone.connected ? "bg-emerald-500" : "bg-zinc-300 dark:bg-zinc-600"}`} aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold">{phone.name}</div>
          <div className="truncate text-xs text-zinc-500">
            {phone.device} · {phone.address} · {phone.connected ? `connected since ${formatClock(phone.signedInAt)}` : `not connected${away ? `, last seen ${away} min ago` : ""}`}
          </div>
          {phone.lastAction ? <div className="truncate text-xs text-zinc-500">Last: {phone.lastAction.label} at {formatClock(phone.lastAction.at)}</div> : null}
        </div>
        {confirming ? null : <Button size="sm" variant="outline" aria-label={`Disconnect ${phone.name}`} onClick={() => setConfirming(true)}>Disconnect</Button>}
      </div>
      {confirming ? (
        <div className="mt-2 rounded-md bg-zinc-50 p-2.5 text-xs dark:bg-zinc-900">
          <p className="text-zinc-600 dark:text-zinc-400">
            Disconnect {phone.name}? They can sign back in with the current PIN unless you change it. A new PIN signs every phone out, so others will need it too.
          </p>
          <div className="mt-2 flex flex-wrap justify-end gap-2">
            <Button size="sm" variant="outline" onClick={() => setConfirming(false)}>Cancel</Button>
            <Button size="sm" variant="outline" onClick={() => send({ type: "disconnectPhone", id: phone.id })}>Disconnect</Button>
            <Button size="sm" variant="destructive" onClick={() => send({ type: "disconnectPhone", id: phone.id, newPin: true })}>Disconnect and change PIN</Button>
          </div>
        </div>
      ) : null}
    </li>
  );
}

const SECTIONS: { id: Section; label: string; icon: typeof Monitor; timerOnly?: boolean; streamOnly?: boolean }[] = [
  { id: "apps", label: "Apps", icon: LayoutGrid },
  { id: "stream", label: "Stream", icon: Radio, streamOnly: true },
  { id: "stage", label: "Stage display", icon: Monitor, timerOnly: true },
  { id: "alerts", label: "Time up and alerts", icon: Bell, timerOnly: true },
  { id: "phone", label: "Phone control", icon: Smartphone, timerOnly: true },
  { id: "links", label: "Linked apps", icon: Link2, timerOnly: true },
  { id: "appearance", label: "Appearance", icon: Sun },
  { id: "startup", label: "Startup and power", icon: Power },
  { id: "updates", label: "Updates", icon: RefreshCw },
  { id: "help", label: "Help", icon: HelpCircle },
];

const SHORTCUTS: [string, string][] = [
  ["→ or N", "Next item"],
  ["Space", "Start, pause or resume"],
  ["← or P", "Previous item"],
  ["+ / −", "Add or take away a minute"],
  ["B", "Blackout the stage"],
  ["M", "Type a stage message"],
  ["Esc", "Clear the stage message"],
  ["Ctrl/Cmd + E", "Edit plans"],
];

/** Which apps this computer uses, and which opens first. */
function AppsSection({ state, update }: { state: AppState; update: (patch: Partial<Settings>) => void }) {
  const names: AppName[] = ["timer", "stream", "monitor"];
  const apps: Record<AppName, boolean> = { timer: state.settings.apps?.timer !== false, stream: state.settings.apps?.stream === true, monitor: state.settings.apps?.monitor === true };
  const enabled = names.filter((app) => apps[app]);
  const start = state.settings.startApp ?? "timer";
  const serviceRunning = isLiveView(state);
  const setApp = (app: AppName, on: boolean) => {
    const next = { ...apps, [app]: on };
    const nextEnabled = names.filter((name) => next[name]);
    if (!nextEnabled.length) return;
    const nextStart = start === "ask" ? (nextEnabled.length > 1 ? "ask" : nextEnabled[0]!) : next[start] ? start : nextEnabled[0]!;
    update({ apps: next, startApp: nextStart });
  };
  return (
    <>
      <h2 className="text-base font-semibold">Apps on this computer</h2>
      <p className="mt-1 text-xs text-zinc-500">One installation, different jobs. Each computer only shows the apps it uses, so someone on the timer never sees the streaming controls.</p>
      <Row title="Timer" hint={serviceRunning && apps.timer ? "A service is running. You can switch the timer off after it ends." : "The stage countdown, plans, phone control and reports. When off, this computer never shows the stage screen or starts a service by itself."}>
        <Switch aria-label="Use the Timer on this computer" checked={apps.timer} disabled={(apps.timer && enabled.length === 1) || (apps.timer && serviceRunning)} onCheckedChange={(on) => setApp("timer", on)} />
      </Row>
      <Row title="Stream" hint="The simpler front for vMix: preview, take, graphics on top, go live. Leave off on computers that only run the timer.">
        <Switch aria-label="Use Stream on this computer" checked={apps.stream} disabled={apps.stream && enabled.length === 1} onCheckedChange={(on) => setApp("stream", on)} />
      </Row>
      <Row title="Monitor" hint="Watches the NDI feeds between EasyWorship, vMix and other computers, and warns you when one stops. Works on a Mac or Windows, on any computer on the same network.">
        <Switch aria-label="Use Monitor on this computer" checked={apps.monitor} disabled={apps.monitor && enabled.length === 1} onCheckedChange={(on) => setApp("monitor", on)} />
      </Row>
      <Row title="Hallel" hint="Worship lyrics and scripture. Coming later in the same installation.">
        <span className="text-xs text-zinc-500">Coming later</span>
      </Row>
      <Row title="Open with" hint={enabled.length > 1 ? "What this computer shows when Service Timer starts." : "Only one app is switched on, so it always opens that."}>
        <Select value={enabled.length > 1 ? start : enabled[0]} disabled={enabled.length < 2} onValueChange={(value) => update({ startApp: value as Settings["startApp"] })}>
          <SelectTrigger className="w-[180px]" aria-label="Open with"><SelectValue /></SelectTrigger>
          <SelectContent>
            {apps.timer ? <SelectItem value="timer">Timer</SelectItem> : null}
            {apps.stream ? <SelectItem value="stream">Stream</SelectItem> : null}
            {apps.monitor ? <SelectItem value="monitor">Monitor</SelectItem> : null}
            {enabled.length > 1 ? <SelectItem value="ask">Ask each time</SelectItem> : null}
          </SelectContent>
        </Select>
      </Row>
    </>
  );
}

/** How the Stream screen reaches vMix, and whether it opens vMix by itself. */
function StreamSection({ state }: { state: AppState }) {
  const vmix = { enabled: false, url: state.vmix.url, inputs: {}, ...state.settings.vmix };
  const { launch } = state.vmix;
  const [url, setUrl] = useState(state.vmix.url);
  useEffect(() => setUrl(state.vmix.url), [state.vmix.url]);
  const address = tidyVmixUrl(url);
  const save = (patch: Partial<VmixSettings>) => send({ type: "saveSettings", settings: { ...state.settings, vmix: { ...vmix, ...patch } } });
  const fileName = (path: string) => path.split(/[\\/]/).pop();
  return (
    <>
      <h2 className="text-base font-semibold">Stream</h2>
      <Row title="vMix address" hint={address ? "Shown in vMix under Settings, Web Controller. On this computer it's http://127.0.0.1:8088." : "That address doesn't look right. It's usually http://127.0.0.1:8088."}>
        <div className="flex gap-2">
          <Input className="w-[200px]" aria-label="vMix address" aria-invalid={!address} value={url} onChange={(event) => setUrl(event.target.value)} />
          <Button disabled={!address || address === state.vmix.url} onClick={() => address && save({ url: address })}>Save</Button>
        </div>
      </Row>
      {launch.possible ? (
        <>
          <Row title="Open vMix automatically" hint="When the Stream screen opens and vMix isn't already running. To have everything ready on Sunday, also set Apps, Open with to Stream.">
            <Switch aria-label="Open vMix automatically" checked={vmix.autoOpen === true} onCheckedChange={(autoOpen) => save({ autoOpen, enabled: autoOpen || vmix.enabled })} />
          </Row>
          <Row title="Open it with this preset" hint={vmix.preset ?? "None chosen, so vMix opens the way it normally does. Choose your Sunday Services preset to have every input ready."}>
            <div className="flex items-center gap-2">
              {vmix.preset ? <Button variant="ghost" onClick={() => send({ type: "clearVmixPreset" })}>Clear</Button> : null}
              <Button title={vmix.preset} onClick={() => send({ type: "chooseVmixFile", file: "preset" })}><span className="max-w-[160px] truncate">{vmix.preset ? fileName(vmix.preset) : "Choose…"}</span></Button>
            </div>
          </Row>
          <Row title="Where vMix is" hint={launch.program ?? "Not found in the usual place."}>
            <Button onClick={() => send({ type: "chooseVmixFile", file: "program" })}>Change…</Button>
          </Row>
        </>
      ) : <p className="mt-3 text-xs text-zinc-500">Service Timer can only open vMix when both are on the same Windows computer.</p>}
      <p className="mt-4 text-xs text-zinc-500">Where the stream goes (YouTube, Facebook), its key and its quality are set in vMix, with the cog beside Stream. vMix doesn't let other apps change them.</p>
    </>
  );
}

function lastSeen(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "last seen just now";
  if (minutes < 60) return `last seen ${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `last seen ${hours} hour${hours === 1 ? "" : "s"} ago`;
  const days = Math.floor(hours / 24);
  return `last seen ${days} day${days === 1 ? "" : "s"} ago`;
}

/** One linked app, with an inline check before removing it. */
function LinkedAppRow({ linked, now }: { linked: LinkedAppInfo; now: number }) {
  const [confirming, setConfirming] = useState(false);
  return (
    <li className="rounded-lg border border-zinc-200 px-3 py-2.5" data-linked-app={linked.app}>
      <div className="flex items-center gap-3">
        <span className={`size-2.5 shrink-0 rounded-full ${linked.connected ? "bg-emerald-500" : "bg-zinc-300 dark:bg-zinc-600"}`} aria-hidden />
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-semibold">{linked.app}</div>
          <div className="truncate text-xs text-zinc-500">{linked.name} · {linked.address} · {linked.connected ? "connected" : lastSeen(now - linked.lastSeenAt)}</div>
        </div>
        {confirming ? null : <Button size="sm" variant="outline" aria-label={`Remove ${linked.app} on ${linked.name}`} onClick={() => setConfirming(true)}>Remove</Button>}
      </div>
      {confirming ? (
        <div className="mt-2 rounded-md bg-zinc-50 p-2.5 text-xs dark:bg-zinc-900">
          <p className="text-zinc-600 dark:text-zinc-400">Remove {linked.app} on {linked.name}? It stops following the timer straight away, and needs a new code to link again.</p>
          <div className="mt-2 flex flex-wrap justify-end gap-2">
            <Button size="sm" variant="outline" onClick={() => setConfirming(false)}>Cancel</Button>
            <Button size="sm" variant="destructive" onClick={() => send({ type: "removeLinkedApp", id: linked.id })}>Remove</Button>
          </div>
        </div>
      ) : null}
    </li>
  );
}

/** Other apps that may follow the timer, read-only. */
function LinksSection({ state, update }: { state: AppState; update: (patch: Partial<Settings>) => void }) {
  const { links } = state;
  const on = Boolean(state.settings.linkedApps);
  const full = links.apps.length >= 8;
  const minutesLeft = Math.max(1, Math.ceil(((links.codeExpiresAt ?? state.now) - state.now) / 60_000));
  return (
    <>
      <h2 className="text-base font-semibold">Linked apps</h2>
      <Row title="Let other apps follow the timer" hint="Linked apps, such as Hallel, can see the running order and the time left. They can't change anything.">
        <Switch aria-label="Let other apps follow the timer" checked={on} onCheckedChange={(linkedApps) => update({ linkedApps })} />
      </Row>
      {on && links.running ? (
        <div className="mt-3 text-sm">
          <div className="text-zinc-500">1. In the other app, enter this address:</div>
          {links.urls.map((url) => <div key={url} className="mt-1 font-mono text-base font-semibold">{url}</div>)}
          {links.error ? <p className="mt-1 text-xs text-amber-700 dark:text-amber-400">{links.error}</p> : null}
          <div className="mt-3 text-zinc-500">2. Then enter a code from here:</div>
          {links.code ? (
            <>
              <div className="mt-1 font-mono text-3xl font-bold tracking-[0.3em]" aria-label="Link code">{links.code}</div>
              <div className="mt-2 flex items-center gap-3">
                <Button onClick={() => send({ type: "cancelLinkCode" })}>Cancel</Button>
                <span className="text-xs text-zinc-500">Works once, for the next {minutesLeft} min.</span>
              </div>
            </>
          ) : (
            <div className="mt-2 flex items-center gap-3">
              <Button disabled={full} onClick={() => send({ type: "newLinkCode" })}>Link an app</Button>
              {full ? <span className="text-xs text-zinc-500">Eight apps are linked, which is the most. Remove one first.</span> : null}
            </div>
          )}
          <p className="mt-3 text-xs text-zinc-500">If Windows asks whether Service Timer may use the network, choose Allow on private networks.</p>
        </div>
      ) : null}
      {on && !links.running ? <p className="mt-3 text-sm text-amber-700 dark:text-amber-400">{links.error ?? "Starting…"}</p> : null}
      {on || links.apps.length ? (
        <section className="mt-6" aria-label="Apps linked to this timer">
          <h3 className="text-sm font-semibold">Apps linked to this timer</h3>
          {links.apps.length ? (
            <ul className="mt-2 grid gap-2">
              {links.apps.map((linked) => <LinkedAppRow key={linked.id} linked={linked} now={state.now} />)}
            </ul>
          ) : <p className="mt-1 text-xs text-zinc-500">No apps yet.</p>}
        </section>
      ) : null}
    </>
  );
}

function Row({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-6 border-b border-zinc-100 py-3 last:border-0">
      <div>
        <div className="text-sm font-medium">{title}</div>
        {hint ? <div className="mt-0.5 text-xs text-zinc-500">{hint}</div> : null}
      </div>
      <div className="shrink-0">{children}</div>
    </div>
  );
}

export function SettingsDialog({
  state,
  open,
  onOpenChange,
  onReplayWalkthrough,
  startSection,
}: {
  state: AppState;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onReplayWalkthrough: () => void;
  /** Open on this section, for example from the phones badge in the header. */
  startSection?: Section;
}) {
  const timerUsed = state.settings.apps?.timer !== false;
  const streamUsed = state.settings.apps?.stream === true;
  const [section, setSection] = useState<Section>(timerUsed ? "stage" : "apps");
  useEffect(() => {
    if (!open || !startSection) return;
    setSection(startSection);
    // From the header's phones button, go straight to the list.
    if (startSection === "phone") {
      const timer = setTimeout(() => document.querySelector('[aria-label="Signed-in phones"]')?.scrollIntoView({ block: "start", behavior: "smooth" }), 120);
      return () => clearTimeout(timer);
    }
  }, [open, startSection]);
  const phones = state.web.phones ?? [];
  const update = (patch: Partial<Settings>) => send({ type: "saveSettings", settings: { ...state.settings, ...patch } });
  const settings = state.settings;
  const isMac = navigator.userAgent.includes("Mac");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="flex h-[min(560px,calc(100vh-48px))] w-[min(820px,calc(100vw-32px))] gap-0 p-0">
        <nav className="flex w-[200px] shrink-0 flex-col gap-1 border-r border-zinc-200 p-3" aria-label="Settings sections">
          <DialogTitle className="px-2 pb-2 pt-1 text-base">Settings</DialogTitle>
          {SECTIONS.filter((entry) => (timerUsed || !entry.timerOnly) && (streamUsed || !entry.streamOnly)).map(({ id, label, icon: Icon }) => (
            <button
              key={id}
              type="button"
              aria-current={section === id ? "page" : undefined}
              onClick={() => setSection(id)}
              className={`flex items-center gap-2 rounded-md px-2 py-2 text-left text-sm ${section === id ? "bg-zinc-100 font-semibold" : "text-zinc-600 hover:bg-zinc-50"}`}
            >
              <Icon className="size-4" /> {label}
              {id === "updates" && state.update.state === "ready" ? <span className="ml-auto size-2 rounded-full bg-blue-500" aria-label="Update ready" /> : null}
            </button>
          ))}
          <div className="mt-auto px-2 text-[11px] text-zinc-500">Version {state.update.currentVersion ?? ""}</div>
        </nav>
        <div className="min-w-0 flex-1 overflow-y-auto p-6 pr-12">
          <DialogDescription className="sr-only">Service Timer settings</DialogDescription>
          {section === "apps" ? <AppsSection state={state} update={update} /> : null}
          {section === "stream" && streamUsed ? <StreamSection state={state} /> : null}
          {section === "stage" && timerUsed ? (
            <>
              <h2 className="text-base font-semibold">Stage display</h2>
              <Row title="Show the timer on" hint={settings.stageOff ? "The timer still runs here and on phones, but no screen shows it." : state.display.mode === "single-monitor" ? "No second screen is connected right now." : "Automatic uses the first screen that isn't this laptop."}>
                <Select
                  value={settings.stageOff ? "off" : settings.stageDisplayId !== undefined && state.display.displays.some((d) => d.id === settings.stageDisplayId) ? String(settings.stageDisplayId) : "automatic"}
                  onValueChange={(value) => update(value === "off" ? { stageOff: true } : { stageOff: false, stageDisplayId: value === "automatic" ? undefined : Number(value) })}
                >
                  <SelectTrigger className="w-[260px]" aria-label="Stage screen"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="automatic">Automatic</SelectItem>
                    {state.display.displays.map((display) => (
                      <SelectItem key={display.id} value={String(display.id)}>{display.label}</SelectItem>
                    ))}
                    <SelectItem value="off">No screen</SelectItem>
                  </SelectContent>
                </Select>
              </Row>
              <Row title="Item names in capitals" hint="For example SERMON instead of Sermon, so names read well from a distance.">
                <Switch aria-label="Item names in capitals" checked={settings.itemNamesUppercase !== false} onCheckedChange={(itemNamesUppercase) => update({ itemNamesUppercase })} />
              </Row>
              <Row title="Which screen is which?" hint="Shows a big number on every screen for a few seconds.">
                <Button onClick={() => send({ type: "identifyDisplays" })}>Identify screens</Button>
              </Row>
            </>
          ) : null}
          {section === "alerts" && timerUsed ? (
            <>
              <h2 className="text-base font-semibold">Time up and alerts</h2>
              <Row title="At time up" hint="What the stage does when an item runs out of time.">
                <ToggleGroup type="single" value={settings.timeUpStyle} onValueChange={(value) => value && update({ timeUpStyle: value as Settings["timeUpStyle"] })} className="flex gap-1">
                  <ToggleGroupItem value="whole-screen" className="h-9">Whole screen red</ToggleGroupItem>
                  <ToggleGroupItem value="digits" className="h-9">Red digits only</ToggleGroupItem>
                </ToggleGroup>
              </Row>
              <Row title="Flash TIME UP" hint="The TIME UP sign flashes while the item is over time. Turn off for anyone sensitive to flashing.">
                <Switch aria-label="Flash TIME UP" checked={settings.flashTimeUp !== false} onCheckedChange={(flashTimeUp) => update({ flashTimeUp })} />
              </Row>
              <Row title="Turn amber when" hint="Items can override this in the plan editor.">
                <Select value={String(settings.warnAtSeconds ?? 120)} onValueChange={(value) => update({ warnAtSeconds: Number(value) })}>
                  <SelectTrigger className="w-[180px]" aria-label="Turn amber when"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {[60, 120, 180, 300].map((seconds) => <SelectItem key={seconds} value={String(seconds)}>{seconds / 60} min left</SelectItem>)}
                  </SelectContent>
                </Select>
              </Row>
              <Row title="Turn red when" hint="Red digits in the last seconds, before the whole screen goes red.">
                <Select value={String(settings.dangerAtSeconds ?? 30)} onValueChange={(value) => update({ dangerAtSeconds: Number(value) })}>
                  <SelectTrigger className="w-[180px]" aria-label="Turn red when"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="0">Off</SelectItem>
                    {[15, 30, 60].map((seconds) => <SelectItem key={seconds} value={String(seconds)}>{seconds < 60 ? `${seconds} s left` : "1 min left"}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Row>
              <h3 className="mt-6 text-sm font-semibold">Stage messages</h3>
              <Row title="Wrap-up message" hint="Shown on the stage near the end of each item. It never covers a message someone has put up, and goes away if time is added.">
                <Select value={String(settings.wrapUpAtSeconds ?? 60)} onValueChange={(value) => update({ wrapUpAtSeconds: Number(value) })}>
                  <SelectTrigger className="w-[180px]" aria-label="Wrap-up message"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="0">Off</SelectItem>
                    {[30, 60, 120, 300].map((seconds) => <SelectItem key={seconds} value={String(seconds)}>{seconds < 60 ? `${seconds} s left` : `${seconds / 60} min left`}</SelectItem>)}
                  </SelectContent>
                </Select>
              </Row>
              {(settings.wrapUpAtSeconds ?? 60) > 0 ? (
                <Row title="Wrap-up wording" hint="What the stage says.">
                  <WordingInput value={settings.wrapUpText ?? "Please wrap up"} onCommit={(wrapUpText) => update({ wrapUpText })} />
                </Row>
              ) : null}
              <Row title="Clear the message on a new item" hint="When the timer moves to another item (Next, automatic, Start now), any message on the stage goes away.">
                <Switch aria-label="Clear the message on a new item" checked={settings.clearMessageOnItemChange !== false} onCheckedChange={(clearMessageOnItemChange) => update({ clearMessageOnItemChange })} />
              </Row>
              <Row title="Chime on this laptop" hint="Only this laptop plays it, never the stage, so the room doesn't hear it.">
                <div className="flex items-center gap-2">
                  <Select value={settings.chime ?? "time-up"} onValueChange={(value) => update({ chime: value as Settings["chime"] })}>
                    <SelectTrigger className="w-[200px]" aria-label="Chime on this laptop"><SelectValue /></SelectTrigger>
                    <SelectContent>
                      <SelectItem value="off">Off</SelectItem>
                      <SelectItem value="time-up">At time up</SelectItem>
                      <SelectItem value="warning-and-time-up">At amber and time up</SelectItem>
                    </SelectContent>
                  </Select>
                  <Button onClick={() => playChime("time-up")}>Test</Button>
                </div>
              </Row>
            </>
          ) : null}
          {section === "phone" && timerUsed ? (
            <>
              <h2 className="text-base font-semibold">Phone control</h2>
              <Row title="Let phones control the timer" hint="Phones on the same Wi-Fi can use Next, Pause, ±1 min, messages, blackout and today's running order. They can't change plans or settings.">
                <Switch aria-label="Let phones control the timer" checked={Boolean(settings.phoneControl)} onCheckedChange={(phoneControl) => update({ phoneControl })} />
              </Row>
              {settings.phoneControl ? (
                state.web.running ? (
                  <div className="mt-3 flex gap-5">
                    {state.web.qrSvg ? (
                      <div className="size-[164px] shrink-0 rounded-lg bg-[#fff] p-2" aria-label="QR code to open phone control" dangerouslySetInnerHTML={{ __html: state.web.qrSvg }} />
                    ) : null}
                    <div className="min-w-0 text-sm">
                      <div className="text-zinc-500">1. Join the church Wi-Fi, then scan the code or open:</div>
                      {state.web.urls.map((url) => <div key={url} className="mt-1 font-mono text-base font-semibold">{url}</div>)}
                      <div className="mt-3 text-zinc-500">2. Enter this PIN:</div>
                      <div className="mt-1 font-mono text-3xl font-bold tracking-[0.3em]" aria-label="Phone PIN">{state.web.pin}</div>
                      <div className="mt-3 flex items-center gap-3">
                        <Button onClick={() => send({ type: "newPhonePin" })}>New PIN</Button>
                        <span className="text-xs text-zinc-500">
                          {state.web.clients === 0 ? "No phones connected." : `${state.web.clients} phone${state.web.clients === 1 ? "" : "s"} connected.`} A new PIN signs every phone out.
                        </span>
                      </div>
                      {state.web.error ? <p className="mt-3 text-xs text-amber-700 dark:text-amber-400">{state.web.error}</p> : null}
                      <p className="mt-3 text-xs text-zinc-500">If Windows asks whether Service Timer may use the network, choose Allow on private networks.</p>
                    </div>
                  </div>
                ) : null
              ) : null}
              {settings.phoneControl && state.web.running ? (
                <section className="mt-6" aria-label="Signed-in phones">
                  <h3 className="text-sm font-semibold">Signed-in phones</h3>
                  {phones.length ? (
                    <ul className="mt-2 grid gap-2">
                      {phones.map((phone) => <PhoneRow key={phone.id} phone={phone} now={state.now} />)}
                    </ul>
                  ) : (
                    <p className="mt-1 text-xs text-zinc-500">No phones yet. Each person enters their name when they sign in, so you can see who is connected here.</p>
                  )}
                </section>
              ) : null}
              {settings.phoneControl && !state.web.running ? (
                <p className="mt-3 text-sm text-amber-700 dark:text-amber-400">{state.web.error ?? "Starting phone control…"}</p>
              ) : null}
            </>
          ) : null}
          {section === "links" && timerUsed ? <LinksSection state={state} update={update} /> : null}
          {section === "appearance" ? (
            <>
              <h2 className="text-base font-semibold">Appearance</h2>
              <Row title="Theme" hint="For this control window. The stage screen is always dark.">
                <ToggleGroup type="single" value={settings.theme ?? "system"} onValueChange={(value) => value && update({ theme: value as Settings["theme"] })} className="flex gap-1" aria-label="Theme">
                  <ToggleGroupItem value="system" className="h-9"><Monitor className="mr-1 inline size-4" />System</ToggleGroupItem>
                  <ToggleGroupItem value="light" className="h-9"><Sun className="mr-1 inline size-4" />Light</ToggleGroupItem>
                  <ToggleGroupItem value="dark" className="h-9"><Moon className="mr-1 inline size-4" />Dark</ToggleGroupItem>
                </ToggleGroup>
              </Row>
            </>
          ) : null}
          {section === "startup" ? (
            <>
              <h2 className="text-base font-semibold">Startup and power</h2>
              <Row title={isMac ? "Open when you log in" : "Open when Windows starts"} hint="So the timer is ready on Sunday morning without anyone opening it.">
                <Switch aria-label="Open at login" checked={settings.openAtLogin} onCheckedChange={(openAtLogin) => update({ openAtLogin })} />
              </Row>
              <Row title="Keep the screen awake" hint="From 30 minutes before the start until the service ends.">
                <Switch aria-label="Keep the screen awake" checked={settings.keepAwake !== false} onCheckedChange={(keepAwake) => update({ keepAwake })} />
              </Row>
              <Row title={isMac ? "Keep running in the menu bar when closed" : "Minimise to the tray when closed"}>
                <Switch aria-label="Minimise to tray" checked={settings.trayOnClose} onCheckedChange={(trayOnClose) => update({ trayOnClose })} />
              </Row>
            </>
          ) : null}
          {section === "updates" ? (
            <>
              <h2 className="text-base font-semibold">Updates</h2>
              <Row title={`Version ${state.update.currentVersion ?? ""}`} hint={
                state.update.portable
                  ? "Portable builds can't update themselves. Download the latest installer from GitHub Releases."
                  : state.update.state === "checking" ? "Checking for updates…"
                    : state.update.state === "downloading" ? `Downloading ${state.update.version ?? "update"}…`
                      : state.update.state === "ready" ? `Version ${state.update.version} is ready. Restart now (about 10 seconds), or it installs next time Service Timer is closed while no service is running.`
                        : state.update.state === "error" ? `Couldn't check: ${state.update.message ?? "unknown error"}`
                          : state.update.message ?? "Updates never install during a service."
              }>
                {state.update.state === "ready"
                  ? <Button variant="default" disabled={state.view.status === "running" || state.view.status === "overrun" || state.view.paused} title="Not during a service" onClick={() => send({ type: "restartToUpdate" })}>Restart to update</Button>
                  : <Button disabled={state.update.portable || state.update.state === "checking" || state.update.state === "downloading"} onClick={() => send({ type: "checkForUpdates" })}>Check now</Button>}
              </Row>
              {state.update.portable ? null : (
                <Row title="Automatic updates" hint="Checks when the app opens, after each service and every 6 hours, never during a service. Updates download in the background.">
                  <Switch aria-label="Automatic updates" checked={settings.automaticUpdates !== false} onCheckedChange={(automaticUpdates) => update({ automaticUpdates })} />
                </Row>
              )}
            </>
          ) : null}
          {section === "help" ? (
            <>
              <h2 className="text-base font-semibold">Help</h2>
              <Row title="Walkthrough" hint="A two-minute tour of the control window.">
                <Button variant="default" onClick={() => { onOpenChange(false); onReplayWalkthrough(); }}>Replay walkthrough</Button>
              </Row>
              <h3 className="mt-4 text-sm font-semibold">Keyboard shortcuts</h3>
              <dl className="mt-2 grid grid-cols-[140px_1fr] gap-y-1.5 text-sm">
                {SHORTCUTS.map(([keys, action]) => (
                  <div key={keys} className="contents">
                    <dt><kbd className="rounded border border-zinc-200 bg-zinc-50 px-1.5 py-0.5 text-xs font-semibold">{keys}</kbd></dt>
                    <dd className="text-zinc-600">{action}</dd>
                  </div>
                ))}
              </dl>
            </>
          ) : null}
        </div>
      </DialogContent>
    </Dialog>
  );
}
