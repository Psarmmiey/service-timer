import { AlertTriangle, ArrowLeft, Expand, MonitorPlay } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { AppState } from "../../shared/ipc";
import {
  ago, appOf, MAX_FEEDS, routeOf, splitSource, stoppedFeeds, vmixInputFor, wallColumns, warningFor,
  type FeedStatus, type MonitorFeed, type MonitorSettings,
} from "../../shared/monitor";
import { tidyVmixUrl } from "../../shared/vmix";
import { FeedPicture, useFeedSound, wallStyle } from "../shared/feed-pictures";
import { formatClock } from "../shared/format";
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle, Input, Select, SelectContent, SelectItem, SelectTrigger, SelectValue, Switch } from "../shared/ui";
import { playChime } from "./chime";
import { send } from "./common";

const PANEL = "rounded-lg border border-zinc-200 bg-white p-3";

function saveMonitor(state: AppState, patch: Partial<MonitorSettings>): void {
  send({ type: "saveSettings", settings: { ...state.settings, monitor: { feeds: [], ...state.settings.monitor, ...patch } } });
}

function saveFeed(state: AppState, source: string, patch: Partial<MonitorFeed>): void {
  const feeds = state.settings.monitor?.feeds ?? [];
  const known = feeds.some((feed) => feed.source === source);
  const fresh: MonitorFeed = { source, name: defaultName(source), watch: false };
  if (patch.watch && feeds.filter((feed) => feed.watch).length >= MAX_FEEDS) {
    toast.error(`Monitor can watch ${MAX_FEEDS} feeds at once. Switch one off first.`);
    return;
  }
  saveMonitor(state, { feeds: known ? feeds.map((feed) => (feed.source === source ? { ...feed, ...patch } : feed)) : [...feeds, { ...fresh, ...patch }] });
}

const defaultName = (source: string) => (splitSource(source).stream || source).slice(0, 60);

function Health({ feed, now }: { feed: FeedStatus; now: number }) {
  const look = feed.health === "good" ? "text-green-700 dark:text-green-400" : feed.health === "stopped" ? "text-red-700 dark:text-red-400" : "text-zinc-500";
  const text = feed.health === "good" ? "Good" : feed.health === "stopped" ? `Stopped ${ago(now - (feed.stoppedAt ?? now))} ago` : "Not sending yet";
  return <span className={`whitespace-nowrap text-[13px] font-semibold ${look}`}><span aria-hidden>●</span> {text}</span>;
}

function reconnect(state: AppState, feed: FeedStatus): void {
  const input = vmixInputFor(feed, state.vmix.inputs);
  if (!input) return;
  send({ type: "vmixReconnect", key: input.key, source: feed.source });
  toast(`Asked vMix to pick up ${feed.name} again on ${input.name}`);
}

/** The red bar for feeds that have stopped. Shown on Monitor, and on Timer and Stream unless switched off. */
export function StoppedFeedsBar({ state, onOpen }: { state: AppState; onOpen: (source: string) => void }) {
  const [checking, setChecking] = useState(false);
  const stopped = stoppedFeeds(state.monitor);
  if (!stopped.length) return null;
  const { title, detail } = warningFor(stopped, state.now);
  const only = stopped.length === 1 ? stopped[0]! : null;
  const canReconnect = only && state.vmix.connected && vmixInputFor(only, state.vmix.inputs);
  return (
    <>
      <div className="flex shrink-0 items-center gap-3 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200" role="alert">
        <AlertTriangle className="size-4 shrink-0" />
        <button type="button" className="min-w-0 flex-1 text-left" title="Show it in Monitor" onClick={() => onOpen(stopped[0]!.source)}><strong>{title}</strong> {detail}</button>
        {canReconnect ? <Button size="sm" variant="destructive" onClick={() => reconnect(state, only)}>Reconnect in vMix</Button> : null}
        <Button size="sm" onClick={() => setChecking(true)}>What to check</Button>
        <Button size="sm" onClick={() => send({ type: "dismissStoppedFeeds" })}>Dismiss</Button>
      </div>
      <Dialog open={checking} onOpenChange={setChecking}>
        <DialogContent>
          <DialogTitle>What to check</DialogTitle>
          <DialogDescription>{stopped.map((feed) => `${feed.name} is ${feed.source}`).join(". ")}.</DialogDescription>
          <ol className="mt-4 list-decimal space-y-2 pl-5 text-sm">
            <li>Is {[...new Set(stopped.map((feed) => appOf(feed.source) ?? "the sending app"))].join(" and ")} still open, and not showing an error?</li>
            <li>Is its NDI output still switched on?</li>
            <li>Is that computer still on the network? Check its cable or Wi-Fi.</li>
            <li>If the feed is good here but still stuck in vMix, open it in Monitor and use Reconnect in vMix.</li>
          </ol>
          <p className="mt-4 text-xs text-zinc-500">This warning goes away by itself when the feed comes back.</p>
          <div className="mt-6 flex justify-end"><Button onClick={() => setChecking(false)}>Close</Button></div>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Chime on this laptop when another feed stops, if switched on. Never on the Timer, whose time up sound is the same. */
export function useFeedChime(state: AppState | null, audible: boolean): void {
  const count = state ? stoppedFeeds(state.monitor).length : 0;
  const before = useRef(0);
  useEffect(() => {
    if (audible && count > before.current && state?.settings.monitor?.chime) playChime("time-up");
    before.current = count;
  }, [count]);
}

function NdiNotice() {
  const [open, setOpen] = useState(false);
  return (
    <p className="mt-auto text-[11px] leading-relaxed text-zinc-500">
      NDI® is a registered trademark of Vizrt NDI AB.{" "}
      <button type="button" className="underline" onClick={() => send({ type: "openNdiSite" })}>ndi.video</button>{" · "}
      <button type="button" className="underline" onClick={() => setOpen(true)}>Terms</button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogTitle>NDI terms</DialogTitle>
          <DialogDescription>Service Timer includes the NDI library, copyright NDI. By using Monitor you agree to these terms.</DialogDescription>
          <ul className="mt-4 list-disc space-y-1.5 pl-5 text-sm">
            <li>Don't change the NDI library, or take off its notices or labels.</li>
            <li>Don't reverse engineer, disassemble or recompile it or its protocols, or get around its technical limits.</li>
            <li>It comes as it is. NDI and its licensors give no warranty, and as far as the law allows, accept no liability for any damages from using it.</li>
            <li>Follow United States export law when passing it on.</li>
            <li>Anyone building on this app with NDI must follow the NDI SDK licence too.</li>
          </ul>
          <p className="mt-4 text-xs text-zinc-500">Service Timer is not made or endorsed by NDI. The full licence is in the app's resources folder, under ndi-licence.</p>
          <div className="mt-6 flex justify-end"><Button onClick={() => setOpen(false)}>Close</Button></div>
        </DialogContent>
      </Dialog>
    </p>
  );
}

function FirstTime({ state }: { state: AppState }) {
  const [choices, setChoices] = useState<Record<string, { watch?: boolean; name?: string }>>({});
  const change = (source: string, patch: { watch?: boolean; name?: string }) => setChoices((current) => ({ ...current, [source]: { ...current[source], ...patch } }));
  const rows = state.monitor.found.map((source) => ({ source, watch: appOf(source) !== undefined, ...choices[source], name: choices[source]?.name ?? defaultName(source) }));
  const chosen = rows.filter((row) => row.watch).length;
  const start = () => saveMonitor(state, { feeds: rows.map((row) => ({ ...row, name: row.name.trim() || defaultName(row.source) })) });
  return (
    <div className="flex min-h-0 flex-1 items-center justify-center p-4">
      <div className="flex max-h-full w-[600px] max-w-full flex-col rounded-xl border border-zinc-200 bg-white p-6">
        <h2 className="text-lg font-semibold">Which feeds should we watch?</h2>
        <p className="mt-1 text-sm text-zinc-500">These NDI feeds are on the network now. Give each one a name people will recognise.</p>
        {state.monitor.problem ? <p role="alert" className="mt-3 text-sm text-red-700 dark:text-red-400">{state.monitor.problem}</p> : null}
        <ul className="mt-4 min-h-0 overflow-y-auto" aria-label="Feeds found">
          {rows.map((row) => (
            <li key={row.source} className="flex items-center gap-3 border-t border-zinc-100 py-2.5">
              <Switch aria-label={`Watch ${row.source}`} checked={row.watch} onCheckedChange={(watch) => change(row.source, { watch })} />
              <span className="min-w-0 flex-1 truncate text-xs text-zinc-500" title={row.source}>{row.source}</span>
              <Input className="w-[230px]" aria-label={`Name for ${row.source}`} maxLength={60} value={row.name} onChange={(event) => change(row.source, { name: event.target.value })} />
            </li>
          ))}
        </ul>
        {rows.length ? null : <p className="border-t border-zinc-100 py-6 text-center text-sm text-zinc-500" role="status">Looking for feeds…</p>}
        <p className="mt-3 text-xs text-zinc-500">
          Missing one? Check its app is open and sending NDI, and that both computers are on the same network.
          {navigator.userAgent.includes("Mac") ? " If your Mac asks about finding devices on your local network, choose Allow." : " If Windows asks whether Service Timer may use the network, choose Allow."}
        </p>
        <div className="mt-4 flex items-end gap-4">
          <NdiNotice />
          <Button variant="default" className="ml-auto" disabled={!chosen || chosen > MAX_FEEDS} onClick={start}>Start watching</Button>
        </div>
      </div>
    </div>
  );
}

/** Opens straight away with one screen, and asks which when there are more. */
function FullScreenButton({ state, source, label, variant }: { state: AppState; source?: string; label: string; variant?: "default" | "outline" }) {
  const [open, setOpen] = useState(false);
  const stage = state.settings.apps?.timer !== false && state.display.mode === "stage-window" ? state.display.stageDisplayId : undefined;
  const { displays } = state.display;
  const show = (displayId: number) => {
    setOpen(false);
    send({ type: "showFeed", source, displayId });
  };
  return (
    <>
      <Button size="sm" variant={variant} onClick={() => (displays.length > 1 ? setOpen(true) : displays[0] && show(displays[0].id))}><Expand className="size-4" /> {label}</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="w-[min(440px,calc(100vw-32px))]">
          <DialogTitle>Show on which screen?</DialogTitle>
          <DialogDescription>It fills the whole screen. Press Esc on it to close.</DialogDescription>
          <div className="mt-4 grid gap-2">
            {displays.map((display) => (
              <Button key={display.id} className="h-11 justify-start" disabled={display.id === stage} onClick={() => show(display.id)}>
                {display.label}{display.id === stage ? " · showing the stage timer" : ""}
              </Button>
            ))}
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

function Wall({ state, onOpen, target }: { state: AppState; onOpen: (source: string) => void; target: string | null }) {
  const { monitor, vmix } = state;
  const feeds = monitor.feeds.filter((feed) => feed.watch);
  const good = feeds.filter((feed) => feed.health === "good").length;
  useEffect(() => {
    if (target) document.querySelector(`[data-feed="${CSS.escape(target)}"]`)?.scrollIntoView({ block: "nearest" });
  }, [target]);
  return (
    <>
      <div className="flex shrink-0 items-center gap-3 rounded-lg border border-zinc-200 bg-white px-3 py-1.5 text-sm">
        <span className="flex-1" role="status">{!feeds.length ? "No feeds are being watched. Switch some on at the side." : good === feeds.length ? (good === 1 ? "The feed is coming through." : `All ${good} feeds are coming through.`) : `${good} of ${feeds.length} feeds coming through.`}</span>
        {feeds.length ? <FullScreenButton state={state} label="Show full screen" /> : null}
      </div>
      <div className="grid min-h-0 flex-1 gap-3 overflow-y-auto p-0.5" style={wallStyle(feeds.length, wallColumns(feeds.length))} aria-label="Feeds">
        {feeds.map((feed) => (
          <button
            key={feed.source}
            type="button"
            data-feed={feed.source}
            aria-label={`Open ${feed.name}`}
            onClick={() => onOpen(feed.source)}
            className={`flex min-h-0 min-w-0 flex-col overflow-hidden rounded-lg border bg-white text-left ${feed.health === "stopped" ? "border-red-600 ring-1 ring-red-600" : "border-zinc-200 hover:border-zinc-400"}`}
          >
            <span className="relative min-h-0 w-full flex-1 bg-[#000]"><FeedPicture source={feed.source} size="small" className={feed.health === "stopped" ? "opacity-30 grayscale" : ""} /></span>
            <span className="grid w-full shrink-0 grid-cols-[minmax(0,1fr)_auto] gap-x-3 px-3 py-1.5">
              <span className="truncate text-sm font-semibold">{feed.name}</span>
              <span className="text-right"><Health feed={feed} now={state.now} /></span>
              <span className="truncate text-xs text-zinc-500">{unchangedNote(feed, state.now) ?? routeOf(feed, vmix.inputs)}</span>
              <span className="text-right text-xs tabular-nums text-zinc-500">{pictureNote(feed)}</span>
            </span>
          </button>
        ))}
      </div>
    </>
  );
}

function pictureNote(feed: FeedStatus): string {
  if (feed.health === "waiting" || !feed.sample) return "";
  const { height, fps } = feed.sample;
  return [height ? `${height}p` : "", fps ? `${fps} fps` : ""].filter(Boolean).join(" · ");
}

/** Lyrics often sit still, so this is a quiet note and never a warning. */
function unchangedNote(feed: FeedStatus, now: number): string | null {
  const since = feed.sample?.unchangedSince;
  return feed.health === "good" && since && now - since >= 60_000 ? `Picture unchanged for ${ago(now - since)}` : null;
}

function FeedList({ state }: { state: AppState }) {
  const { monitor, settings } = state;
  const unnamed = monitor.found.filter((source) => !monitor.feeds.some((feed) => feed.source === source));
  const rows = [
    ...monitor.feeds.map((feed) => ({ source: feed.source, title: feed.name, watch: feed.watch, found: feed.found })),
    ...unnamed.map((source) => ({ source, title: `New: ${defaultName(source)}`, watch: false, found: true })),
  ];
  const forget = (source: string) => saveMonitor(state, { feeds: monitorFeeds(state).filter((feed) => feed.source !== source) });
  return (
    <>
      <section className={`${PANEL} flex min-h-0 flex-col`} aria-label="Feeds on the network">
        <h2 className="text-sm font-semibold">Feeds on the network</h2>
        <p className="mb-1 mt-0.5 text-[11px] text-zinc-500">Switch on the ones to watch.</p>
        <ul className="min-h-0 overflow-y-auto">
          {rows.map((row) => (
            <li key={row.source} className="flex items-center gap-2 border-t border-zinc-100 py-2">
              <div className="min-w-0 flex-1">
                <div className="truncate text-sm">{row.title}</div>
                <div className="truncate text-[11px] text-zinc-500" title={row.source}>{row.found ? row.source : `Not on the network · ${row.source}`}</div>
              </div>
              {!row.found && !row.watch ? <Button size="sm" variant="ghost" aria-label={`Remove ${row.title}`} onClick={() => forget(row.source)}>Remove</Button> : null}
              <Switch aria-label={`Watch ${row.title}`} checked={row.watch} onCheckedChange={(watch) => saveFeed(state, row.source, { watch })} />
            </li>
          ))}
        </ul>
      </section>
      <section className={PANEL} aria-label="If a feed stops">
        <h2 className="text-sm font-semibold">If a feed stops</h2>
        {settings.apps?.stream ? (
          <label className="mt-2 flex items-center gap-2 text-sm"><span className="flex-1">Show it on Stream too</span>
            <Switch aria-label="Show it on Stream too" checked={settings.monitor?.warnElsewhere !== false} onCheckedChange={(warnElsewhere) => saveMonitor(state, { warnElsewhere })} />
          </label>
        ) : null}
        <label className="mt-2 flex items-center gap-2 text-sm"><span className="flex-1">Chime on this computer</span>
          <Switch aria-label="Chime on this computer" checked={settings.monitor?.chime === true} onCheckedChange={(chime) => saveMonitor(state, { chime })} />
        </label>
      </section>
    </>
  );
}

const monitorFeeds = (state: AppState) => state.settings.monitor?.feeds ?? [];

function InVmix({ state, feed }: { state: AppState; feed: FeedStatus }) {
  const { vmix } = state;
  // On a Mac, vMix is always on another computer, so the usual address would never work.
  const [url, setUrl] = useState(vmix.enabled || !navigator.userAgent.includes("Mac") ? vmix.url : "");
  const address = tidyVmixUrl(url);
  const input = vmixInputFor(feed, vmix.inputs);
  const ndiInputs = vmix.inputs.filter((item) => item.type.toLowerCase() === "ndi");
  const connect = () => address && send({ type: "saveSettings", settings: { ...state.settings, vmix: { inputs: {}, ...state.settings.vmix, enabled: true, url: address } } });
  return (
    <section className={PANEL} aria-label="Where it goes">
      <h2 className="text-sm font-semibold">Where it goes</h2>
      <Select value={feed.to ?? (input ? `vmix:${input.key}` : "unknown")} onValueChange={(to) => saveFeed(state, feed.source, { to: to === "unknown" ? undefined : to })}>
        <SelectTrigger className="mt-2 w-full" aria-label="Where it goes"><SelectValue placeholder="A vMix input" /></SelectTrigger>
        <SelectContent>
          <SelectItem value="unknown">Not set</SelectItem>
          <SelectItem value="easyworship">EasyWorship</SelectItem>
          {ndiInputs.map((item) => <SelectItem key={item.key} value={`vmix:${item.key}`}>vMix: {item.number} {item.name}</SelectItem>)}
        </SelectContent>
      </Select>
      {feed.to === "easyworship" ? <p className="mt-2 text-xs text-zinc-500">EasyWorship can't be reconnected from here. If it's stuck, choose the feed again in EasyWorship.</p>
        : vmix.connected ? <Button className="mt-2 w-full" disabled={!input} title={input ? undefined : "Choose the vMix input first"} onClick={() => reconnect(state, feed)}>Reconnect in vMix</Button>
          : (
            <div className="mt-2 grid gap-2">
              <p className="text-xs text-zinc-500">To reconnect feeds from here, enter the address vMix shows under Settings, Web Controller.</p>
              <div className="flex gap-2">
                <Input aria-label="vMix address" placeholder="http://192.168.1.20:8088" aria-invalid={Boolean(url) && !address} value={url} onChange={(event) => setUrl(event.target.value)} />
                <Button disabled={!address} onClick={connect}>Connect</Button>
              </div>
              {vmix.enabled && vmix.error ? <p className="text-xs text-amber-700 dark:text-amber-400" role="status">{vmix.error}</p> : null}
            </div>
          )}
    </section>
  );
}

function OneFeed({ state, feed, onBack, onOpen }: { state: AppState; feed: FeedStatus; onBack: () => void; onOpen: (source: string) => void }) {
  const [listen, setListen] = useState(false);
  const [name, setName] = useState(feed.name);
  const levels = useFeedSound(feed.source, listen);
  const saveName = () => {
    const next = name.trim();
    if (next && next !== feed.name) saveFeed(state, feed.source, { name: next });
    else setName(feed.name);
  };
  const { sample } = feed;
  const today = new Date(state.now).toDateString();
  const stops = feed.stops.filter((stop) => new Date(stop.at).toDateString() === today);
  const lastStop = stops.at(-1);
  const facts: [string, string][] = [
    ["From", feed.source],
    ["Picture", [sample?.width ? `${sample.width} × ${sample.height}` : "", sample?.fps ? `${sample.fps} fps` : ""].filter(Boolean).join(", ") || "None yet"],
    ["Missed frames", `${sample?.missedLastMinute ?? 0} in the last minute`],
    ["Watching since", feed.since ? formatClock(feed.since) : "Not sending yet"],
    ["Stopped today", lastStop ? `${stops.length === 1 ? "Once" : `${stops.length} times, last`}, ${formatClock(lastStop.at)} for ${ago(lastStop.ms)}` : "No"],
  ];
  return (
    <>
      <div className="flex min-h-0 min-w-0 flex-col gap-3">
        <StoppedFeedsBar state={state} onOpen={onOpen} />
        <div className="flex shrink-0 items-center gap-3 rounded-lg border border-zinc-200 bg-white px-3 py-1.5">
          <Button size="sm" onClick={onBack}><ArrowLeft className="size-4" /> Back to all feeds</Button>
          <span className="min-w-0 flex-1 truncate text-sm font-semibold">{feed.name} <Health feed={feed} now={state.now} /></span>
          <FullScreenButton state={state} source={feed.source} label="Full screen" variant="default" />
        </div>
        <div className="relative min-h-0 flex-1 overflow-hidden rounded-lg bg-[#000]"><FeedPicture source={feed.source} size="large" className={feed.health === "stopped" ? "opacity-30 grayscale" : ""} /></div>
        <div className="flex h-[92px] shrink-0 gap-2.5 overflow-x-auto p-0.5" aria-label="Other feeds">
          {state.monitor.feeds.filter((other) => other.watch).map((other) => (
            <button key={other.source} type="button" title={other.name} aria-label={`Open ${other.name}`} aria-current={other.source === feed.source} onClick={() => onOpen(other.source)} className={`relative aspect-video h-full shrink-0 overflow-hidden rounded-md bg-[#000] ring-2 ${other.health === "stopped" ? "ring-red-600" : other.source === feed.source ? "ring-zinc-950" : "ring-transparent"}`}>
              <FeedPicture source={other.source} size="small" className={other.health === "stopped" ? "opacity-30 grayscale" : ""} />
            </button>
          ))}
        </div>
      </div>
      <aside className="flex min-h-0 flex-col gap-3 overflow-y-auto">
        <section className={PANEL} aria-label="About this feed">
          <h2 className="text-sm font-semibold">About this feed</h2>
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1.5 text-[13px]">
            {facts.map(([label, value]) => <div key={label} className="contents"><dt className="text-zinc-500">{label}</dt><dd className="text-right [overflow-wrap:anywhere]">{value}</dd></div>)}
          </dl>
        </section>
        <section className={PANEL} aria-label="Sound">
          <h2 className="text-sm font-semibold">Sound</h2>
          <div className="mt-2 grid gap-1" role="img" aria-label={levels.some((level) => level > 0.001) ? "Sound is coming through" : "No sound"}>
            {[0, 1].map((side) => <div key={side} className="h-1.5 overflow-hidden rounded-full bg-zinc-200"><div className="h-full bg-green-600" style={{ width: `${Math.min(100, Math.sqrt(levels[side] ?? levels[0] ?? 0) * 100)}%` }} /></div>)}
          </div>
          <label className="mt-3 flex items-center gap-2 text-sm">
            <span className="flex-1">Listen on this computer<span className="block text-[11px] text-zinc-500">{listen ? "On. Use headphones, or the room may hear it." : "Off, so the room never hears it."}</span></span>
            <Switch aria-label="Listen on this computer" checked={listen} onCheckedChange={setListen} />
          </label>
        </section>
        <InVmix key={state.vmix.url} state={state} feed={feed} />
        <section className={PANEL} aria-label="Name">
          <h2 className="text-sm font-semibold">Name</h2>
          <Input className="mt-2" aria-label="Feed name" maxLength={60} value={name} onChange={(event) => setName(event.target.value)} onBlur={saveName} onKeyDown={(event) => { if (event.key === "Enter") saveName(); }} />
        </section>
      </aside>
    </>
  );
}

export function MonitorView({ state, target }: { state: AppState; /** A feed to bring into view, from a warning on another screen. */ target: { source: string } | null }) {
  const [open, setOpen] = useState<string | null>(null);
  const [scrollTo, setScrollTo] = useState<string | null>(target?.source ?? null);
  const problemSeen = useRef(state.vmix.problem?.at);
  useEffect(() => {
    const { problem } = state.vmix;
    if (!problem || problem.at === problemSeen.current) return;
    problemSeen.current = problem.at;
    toast.error(problem.text, { id: "vmix-problem" });
  }, [state.vmix.problem?.at]);

  if (!state.settings.monitor) return <FirstTime state={state} />;
  const feed = state.monitor.feeds.find((item) => item.source === open && item.watch);
  const find = (source: string) => {
    setOpen(null);
    setScrollTo(source);
  };
  return (
    <div className="grid min-h-0 flex-1 grid-cols-[minmax(0,1fr)_280px] grid-rows-[minmax(0,1fr)] gap-3 p-3">
      {feed ? <OneFeed key={feed.source} state={state} feed={feed} onBack={() => setOpen(null)} onOpen={setOpen} /> : (
        <>
          <div className="flex min-h-0 min-w-0 flex-col gap-3">
            {state.monitor.problem ? (
              <div role="alert" className="flex items-center gap-3 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200"><MonitorPlay className="size-4" /> {state.monitor.problem}</div>
            ) : null}
            <StoppedFeedsBar state={state} onOpen={find} />
            <Wall state={state} onOpen={setOpen} target={scrollTo} />
          </div>
          <aside className="flex min-h-0 flex-col gap-3">
            <FeedList state={state} />
            <NdiNotice />
          </aside>
        </>
      )}
    </div>
  );
}
