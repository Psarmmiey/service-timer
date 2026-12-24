import { AlertTriangle, Camera, ChevronLeft, ChevronRight, Circle, Layers, ListMusic, Pause, Pencil, Play, Radio, RefreshCw, RotateCcw, Settings2, Undo2, Video, Volume2, VolumeX } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import type { AppState } from "../../shared/ipc";
import { GROUP_LABELS, homeCamera, pickVideoDevice, tidyVmixUrl, transportFor, type ArrangedInput, type InputGroup } from "../../shared/vmix";
import { formatStageTime } from "../shared/format";
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle, Input, Switch } from "../shared/ui";
import { ArrangeInputsDialog } from "./arrange-inputs";
import { isLiveView, send } from "./common";
import { Meter, PlayerDialog, SoundDialog, WordsDialog } from "./stream-dialogs";
import { useVideoDevices, useVideoStream, VideoSettingsDialog, VideoSurface, type VideoFeed } from "./vmix-video";

type Tab = "all" | Exclude<InputGroup, "ontop" | "hidden">;
const TABS: Tab[] = ["all", "camera", "word", "slides", "videos"];

/** A still picture of a vMix input, refreshed whenever vMix gives a new one. */
function Thumb({ input, version, className = "" }: { input?: ArrangedInput; version?: number; className?: string }) {
  const [src, setSrc] = useState<string | null>(null);
  useEffect(() => {
    if (!input) {
      setSrc(null);
      return;
    }
    let cancelled = false;
    void window.api.getVmixThumb(input.key).then((data) => { if (!cancelled && data) setSrc(data); });
    return () => { cancelled = true; };
  }, [input?.key, version]);
  return (
    <div className={`relative flex aspect-video items-center justify-center overflow-hidden bg-[#0b0b0c] text-center text-xs font-semibold text-[#fafafa] ${className}`}>
      {src ? <img src={src} alt="" className="absolute inset-0 size-full object-cover" /> : <span className="px-2 opacity-70">{input?.name ?? "Nothing"}</span>}
    </div>
  );
}

/** Preview or Live: real video when vMix's webcam is playing, otherwise the latest still. */
function Pane({ input, version, feed, role, className }: { input?: ArrangedInput; version?: number; feed: VideoFeed; role: "Preview" | "Live"; className: string }) {
  return (
    <div className={`relative overflow-hidden ${className}`}>
      <Thumb input={input} version={version} />
      {feed.stream ? <VideoSurface stream={feed.stream} label={`${role} video`} /> : null}
      <span className="absolute right-1.5 top-1.5 rounded bg-black/60 px-1.5 py-0.5 text-[10px] text-[#fafafa]" data-testid={`${role.toLowerCase()}-kind`}>{feed.stream ? "Video" : "Still"}</span>
    </div>
  );
}

/** Slides, lists and videos: step, play and start again, for whatever is in this pane. */
function Transport({ input, role }: { input?: ArrangedInput; role: "Preview" | "Live" }) {
  const { steps, plays } = transportFor(input);
  const running = input?.state.toLowerCase() === "running";
  const left = input?.duration ? Math.max(0, input.duration - (input.position ?? 0)) : null;
  // Always the same height, so Take never moves when the input changes.
  return (
    <div className="mt-1.5 flex h-8 items-center gap-1.5" role="group" aria-label={`${role} controls`}>
      {input && steps ? (
        <>
          <Button size="sm" onClick={() => send({ type: "vmixStep", key: input.key, forward: false })}><ChevronLeft className="size-4" /> Previous {steps}</Button>
          <Button size="sm" onClick={() => send({ type: "vmixStep", key: input.key, forward: true })}>Next {steps} <ChevronRight className="size-4" /></Button>
        </>
      ) : null}
      {input && plays ? (
        <>
          <Button size="sm" onClick={() => send({ type: "vmixPlay", key: input.key, on: !running })}>{running ? <><Pause className="size-4" /> Pause</> : <><Play className="size-4" /> Play</>}</Button>
          <Button size="sm" onClick={() => send({ type: "vmixRestart", key: input.key })}><RotateCcw className="size-4" /> From the start</Button>
          {left !== null ? <span className="ml-auto text-xs tabular-nums text-zinc-500">{formatStageTime(left)} left</span> : null}
        </>
      ) : null}
    </div>
  );
}

/** The same controls on a card, so slides can be lined up and music played without taking the picture. */
function CardControls({ input, onOpen }: { input: ArrangedInput; onOpen: () => void }) {
  const { steps, plays } = transportFor(input);
  if (!steps && !plays) return null;
  const running = input.state.toLowerCase() === "running";
  const button = "h-7 min-w-0 flex-1 rounded-none border-0 px-0";
  return (
    <div className="flex border-t border-zinc-100">
      {steps ? <Button className={button} aria-label={`Previous ${steps} of ${input.name}`} title={`Previous ${steps}`} onClick={() => send({ type: "vmixStep", key: input.key, forward: false })}><ChevronLeft className="size-4" /></Button> : null}
      {plays ? <Button className={button} aria-label={`${running ? "Pause" : "Play"} ${input.name}`} title={running ? "Pause" : "Play"} onClick={() => send({ type: "vmixPlay", key: input.key, on: !running })}>{running ? <Pause className="size-3.5" /> : <Play className="size-3.5" />}</Button> : null}
      {steps ? <Button className={button} aria-label={`Next ${steps} of ${input.name}`} title={`Next ${steps}`} onClick={() => send({ type: "vmixStep", key: input.key, forward: true })}><ChevronRight className="size-4" /></Button> : null}
      {plays ? <Button className={button} aria-label={`Open player for ${input.name}`} title={input.tracks ? "Tracks, volume and repeat" : "Volume and repeat"} onClick={onOpen}><ListMusic className="size-3.5" /></Button> : null}
    </div>
  );
}

function ConfirmButton({ label, confirmTitle, confirmText, confirmLabel, onConfirm, className, variant }: {
  label: ReactNode; confirmTitle: string; confirmText: string; confirmLabel: string; onConfirm: () => void; className?: string; variant?: "default" | "outline" | "destructive";
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant={variant} className={className} onClick={() => setOpen(true)}>{label}</Button>
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogTitle>{confirmTitle}</DialogTitle>
          <DialogDescription>{confirmText}</DialogDescription>
          <div className="mt-6 flex justify-end gap-2">
            <Button variant="outline" onClick={() => setOpen(false)}>Cancel</Button>
            <Button variant="destructive" onClick={() => { onConfirm(); setOpen(false); }}>{confirmLabel}</Button>
          </div>
        </DialogContent>
      </Dialog>
    </>
  );
}

/** Connect screen shown until the console is switched on and vMix answers. */
function ConnectPanel({ state }: { state: AppState }) {
  const [url, setUrl] = useState(state.vmix.url);
  const address = tidyVmixUrl(url);
  const { launch } = state.vmix;
  const connect = () => address && send({ type: "saveSettings", settings: { ...state.settings, vmix: { ...state.settings.vmix, enabled: true, url: address, inputs: state.settings.vmix?.inputs ?? {} } } });
  return (
    <div className="mx-auto mt-16 max-w-lg rounded-xl border border-zinc-200 bg-white p-6">
      <h2 className="text-lg font-semibold">Stream console</h2>
      <p className="mt-1 text-sm text-zinc-500">
        Big, plain buttons for vMix: pick what's next, check it in Preview, then Take. Graphics on top have their own row, so a camera can never end up covering the picture.
      </p>
      <ol className="mt-4 list-decimal space-y-1 pl-5 text-sm text-zinc-600">
        <li>In vMix, open Settings, Web Controller, and tick Enable (port 8088).</li>
        <li>{launch.possible ? "Press Connect if vMix is open, or Open vMix if it isn't." : "Keep vMix open, then press Connect."}</li>
      </ol>
      <label className="mt-4 grid gap-1 text-xs font-medium">vMix address
        <Input value={url} onChange={(event) => setUrl(event.target.value)} aria-label="vMix address" />
      </label>
      {address ? null : <p className="mt-3 text-sm text-red-700 dark:text-red-400" role="alert">That address doesn't look right. It's usually http://127.0.0.1:8088.</p>}
      {!state.vmix.enabled ? null : launch.opening
        ? <p className="mt-3 text-sm text-zinc-600" role="status">Opening vMix. This screen connects by itself when vMix is ready.</p>
        : launch.problem || state.vmix.error ? <p className="mt-3 text-sm text-amber-700 dark:text-amber-400" role="status">{launch.problem ?? state.vmix.error}</p> : null}
      {launch.possible ? (
        <label className="mt-4 flex items-center gap-2 text-sm">
          <Switch aria-label="Open vMix automatically" checked={state.settings.vmix?.autoOpen === true} onCheckedChange={(autoOpen) => send({ type: "saveSettings", settings: { ...state.settings, vmix: { url: state.vmix.url, inputs: {}, ...state.settings.vmix, enabled: autoOpen || state.vmix.enabled, autoOpen } } })} />
          Open vMix by itself whenever this screen opens
        </label>
      ) : null}
      <div className="mt-4 flex gap-2">
        {launch.possible ? <Button variant="outline" disabled={!address || launch.opening} onClick={() => { connect(); send({ type: "openVmix", auto: false }); }}>{launch.opening ? "Opening vMix…" : "Open vMix"}</Button> : null}
        <Button variant="default" disabled={!address} onClick={connect}>{state.vmix.enabled ? "Try again" : "Connect"}</Button>
        {state.vmix.enabled ? <Button variant="outline" onClick={() => send({ type: "saveSettings", settings: { ...state.settings, vmix: { url: state.vmix.url, ...state.settings.vmix, enabled: false, autoOpen: false, inputs: state.settings.vmix?.inputs ?? {} } } })}>Switch off</Button> : null}
      </div>
    </div>
  );
}

export function StreamView({ state }: { state: AppState }) {
  const [tab, setTab] = useState<Tab>("all");
  const [arrangeOpen, setArrangeOpen] = useState(false);
  const [videoOpen, setVideoOpen] = useState(false);
  const [soundOpen, setSoundOpen] = useState(false);
  const [playerKey, setPlayerKey] = useState<string | null>(null);
  const [wordsKey, setWordsKey] = useState<string | null>(null);
  const vmix = state.vmix;
  const vmixState = vmix.state;

  // Open vMix with this screen, if the church has switched that on. The main process checks.
  const autoOpen = state.settings.vmix?.autoOpen === true;
  useEffect(() => {
    if (autoOpen) send({ type: "openVmix", auto: true });
  }, [autoOpen]);

  // Say once when a press couldn't be done; never repeat an old one when the screen reopens.
  const problemSeen = useRef(vmix.problem?.at);
  useEffect(() => {
    if (!vmix.problem || vmix.problem.at === problemSeen.current) return;
    problemSeen.current = vmix.problem.at;
    toast.error(vmix.problem.text, { id: "vmix-problem" });
  }, [vmix.problem?.at]);

  // Moving pictures: only while vMix's External output feeds its webcams.
  const devices = useVideoDevices();
  const choices = state.settings.vmix?.video;
  const liveDevice = pickVideoDevice(devices, "live", choices?.live);
  const previewDevice = pickVideoDevice(devices, "preview", choices?.preview);
  const connected = Boolean(vmix.enabled && vmix.connected && vmixState);
  const external = vmixState?.external ?? false;
  const liveFeed = useVideoStream(connected && external ? liveDevice : null);
  const previewFeed = useVideoStream(connected && external ? previewDevice : null);
  const wantsExternal = connected && !external && Boolean(liveDevice || previewDevice);
  // Switch External on once when the console needs it. If someone turns it off in vMix, the
  // console offers a button rather than fighting them.
  const startedExternal = useRef(false);
  useEffect(() => {
    if (wantsExternal && !startedExternal.current) {
      startedExternal.current = true;
      send({ type: "vmixExternal", on: true });
    }
  }, [wantsExternal]);
  useEffect(() => {
    window.api.setVmixVideo(Boolean(liveFeed.stream), Boolean(previewFeed.stream));
  }, [liveFeed.stream, previewFeed.stream]);
  useEffect(() => () => window.api.setVmixVideo(false, false), []);
  const videoNote = wantsExternal && startedExternal.current
    ? "external"
    : (liveDevice && liveFeed.problem) || (previewDevice && previewFeed.problem) || null;

  // Once connected, a drop keeps the console on screen with its last picture rather than swapping
  // the whole screen away in the middle of a service.
  if (!vmix.enabled || !vmixState) return <ConnectPanel state={state} />;

  const byNumber = (number: number) => vmix.inputs.find((input) => input.number === number);
  const preview = byNumber(vmixState.preview);
  const live = byNumber(vmixState.active);
  const pickable = vmix.inputs.filter((input) => input.group !== "ontop" && input.group !== "hidden");
  const shown = pickable.filter((input) => tab === "all" || input.group === tab);
  const onTop = vmix.inputs.filter((input) => input.group === "ontop");
  const showing = new Set(vmixState.overlays.filter((value): value is number => value !== null));
  const view = state.view;
  const timerLive = isLiveView(state);
  const camera = homeCamera(vmix.inputs);
  const master = vmixState.master;

  return (
    <div className="flex min-h-0 flex-1 flex-col" aria-label="Stream console">
    {vmix.connected ? null : (
      <div className="mx-3 mt-3 flex items-center gap-3 rounded-lg border border-amber-400 bg-amber-50 px-3 py-2 text-sm text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200" role="alert">
        <AlertTriangle className="size-4 shrink-0" />
        <span className="flex-1">{vmix.launch.opening ? "Opening vMix." : `Lost touch with vMix, trying again. This is the last picture; the stream itself may be fine. ${vmix.launch.problem ?? vmix.error ?? ""}`}</span>
        {vmix.launch.possible && !vmix.launch.opening ? <Button size="sm" onClick={() => send({ type: "openVmix", auto: false })}>Open vMix</Button> : null}
      </div>
    )}
    <div className={`grid min-h-0 flex-1 grid-cols-[1fr_260px] gap-3 p-3 ${vmix.connected ? "" : "opacity-50"}`} inert={!vmix.connected}>
      <div className="flex min-h-0 min-w-0 flex-col gap-3 [container-type:size]">
        {vmix.streamAlert ? (
          <div className="flex items-center gap-3 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200" role="alert">
            <Radio className="size-4 shrink-0" />
            <span className="flex-1">{vmix.streamAlert === "stopped" ? "The stream has stopped, and not from here. People online can't see the service." : "vMix hasn't started streaming. Check the internet, and the Stream settings in vMix."}</span>
            <Button size="sm" variant="destructive" onClick={() => send({ type: "vmixStreaming", on: true })}>Go live again</Button>
            <Button size="sm" onClick={() => send({ type: "dismissStreamAlert" })}>Dismiss</Button>
          </div>
        ) : null}
        {master?.muted ? (
          <div className="flex items-center gap-3 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200" role="alert">
            <VolumeX className="size-4 shrink-0" />
            <span className="flex-1">Sound is off, so people online can't hear anything.</span>
            <Button size="sm" variant="destructive" onClick={() => send({ type: "vmixSound", on: true })}>Turn sound on</Button>
          </div>
        ) : null}
        {vmix.strays.length ? (
          <div className="flex items-center gap-3 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200" role="alert">
            <AlertTriangle className="size-4 shrink-0" />
            <span className="flex-1">{vmix.strays.map((input) => input.name).join(" and ")} {vmix.strays.length === 1 ? "is" : "are"} on an overlay, covering the picture. That's what makes the stream look black or stuck.</span>
            <Button size="sm" variant="destructive" onClick={() => send({ type: "vmixFixStrays" })}>Fix it</Button>
          </div>
        ) : null}

        {/* As wide as the window allows, but never so tall that the input cards are squeezed out. */}
        <div className="mx-auto grid w-full max-w-[calc(100cqh+7.5rem)] shrink-0 grid-cols-[1fr_auto_1fr] items-center gap-3 [@media(min-height:700px)]:max-w-[calc(196cqh+7.5rem)]" data-testid="monitors">
          <figure className="min-w-0">
            <figcaption className="mb-1 flex justify-between text-[11px] text-zinc-500"><span>PREVIEW · only you see this</span><span className="truncate pl-2 font-medium text-zinc-700">{preview?.name}</span></figcaption>
            <Pane role="Preview" input={preview} version={preview ? vmix.thumbs[preview.key] : undefined} feed={previewFeed} className="rounded-lg ring-2 ring-green-600" />
            <Transport input={preview} role="Preview" />
          </figure>
          <div className="grid gap-2">
            <Button variant="default" className="h-14 w-24 text-base font-semibold" disabled={!preview || preview.number === live?.number} onClick={() => send({ type: "vmixTake", transition: "Cut" })}>Take</Button>
            <Button className="h-10 w-24" disabled={!preview || preview.number === live?.number} onClick={() => send({ type: "vmixTake", transition: "Fade" })}>Fade</Button>
          </div>
          <figure className="min-w-0">
            <figcaption className="mb-1 flex justify-between text-[11px] text-zinc-500"><span className="font-semibold text-red-700 dark:text-red-400">LIVE{vmixState.streaming ? " · on the stream" : ""}</span><span className="truncate pl-2 font-medium text-zinc-700">{live?.name}</span></figcaption>
            <div className="relative">
              <Pane role="Live" input={live} version={live ? vmix.thumbs[live.key] : undefined} feed={liveFeed} className="rounded-lg ring-2 ring-red-600" />
              {vmixState.fadeToBlack ? <div className="absolute inset-0 flex items-center justify-center rounded-lg flex-col gap-2 bg-black/90 text-sm font-semibold text-[#fafafa]">Faded to black<Button size="sm" onClick={() => send({ type: "vmixLiftBlack" })}>Show the picture</Button></div> : null}
              {showing.size ? (
                <div className="absolute bottom-1.5 left-1.5 right-1.5 flex flex-wrap gap-1">
                  {[...showing].map((number) => <span key={number} className="rounded bg-black/70 px-1.5 py-0.5 text-[10px] text-[#fafafa]">+ {byNumber(number)?.name ?? `Input ${number}`}</span>)}
                </div>
              ) : null}
            </div>
            <Transport input={live} role="Live" />
          </figure>
        </div>

        {videoNote ? (
          <div className="mx-auto flex w-full items-center gap-2 text-xs text-zinc-500" role="status">
            {videoNote === "external" ? (
              <>
                <span className="flex-1">Video needs vMix's External output, which is off. Showing still pictures.</span>
                <Button size="sm" variant="outline" className="h-7" onClick={() => send({ type: "vmixExternal", on: true })}>Turn on</Button>
              </>
            ) : <span className="flex-1">{videoNote} Showing still pictures.</span>}
          </div>
        ) : null}

        {vmix.pictures ? null : <p className="text-xs text-zinc-500" role="status">vMix is on another computer, so inputs show names instead of pictures.</p>}

        <div className="flex items-center gap-1" role="tablist" aria-label="Input groups">
          {TABS.map((key) => (
            <Button key={key} size="sm" role="tab" aria-selected={tab === key} variant={tab === key ? "default" : "outline"} onClick={() => setTab(key)}>
              {key === "all" ? "All" : GROUP_LABELS[key]}
            </Button>
          ))}
          <div className="flex-1" />
          <Button size="sm" variant="ghost" onClick={() => setVideoOpen(true)}><Video className="size-4" /> Video</Button>
          <Button size="sm" variant="ghost" onClick={() => setArrangeOpen(true)}><Settings2 className="size-4" /> Arrange inputs</Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto pr-1">
          <div className="grid grid-cols-[repeat(auto-fill,minmax(170px,1fr))] gap-2" aria-label="Inputs">
            {shown.map((input) => {
              const isLive = input.number === live?.number;
              const isPreview = input.number === preview?.number;
              return (
                <div key={input.key} className={`overflow-hidden rounded-lg border bg-white ${isLive ? "border-red-600 ring-2 ring-red-600" : isPreview ? "border-green-600 ring-2 ring-green-600" : "border-zinc-200"}`}>
                  <button type="button" className="block w-full text-left" aria-label={`Preview ${input.name}`} onClick={() => send({ type: "vmixPreview", key: input.key })}>
                    <div className="relative">
                      <Thumb input={input} version={vmix.thumbs[input.key]} />
                      {isLive || isPreview ? <span className={`absolute left-1.5 top-1.5 rounded px-1.5 py-0.5 text-[10px] font-semibold text-[#fff] ${isLive ? "bg-red-600" : "bg-green-700"}`}>{isLive ? "LIVE" : "PREVIEW"}</span> : null}
                    </div>
                    <div className="px-2 py-1.5">
                      <div className="truncate text-sm font-medium">{input.name}</div>
                      <div className="truncate text-[11px] text-zinc-500">{input.tracks?.find((track) => track.selected)?.name ?? GROUP_LABELS[input.group as Exclude<InputGroup, "hidden">]}</div>
                    </div>
                  </button>
                  <CardControls input={input} onOpen={() => setPlayerKey(input.key)} />
                  {input.type.toLowerCase() === "ndi" ? (
                    <button type="button" className="flex w-full items-center gap-1 border-t border-zinc-100 px-2 py-1 text-[11px] text-zinc-600 hover:bg-zinc-50" onClick={() => send({ type: "vmixReconnect", key: input.key })} aria-label={`Reconnect ${input.name}`}>
                      <RefreshCw className="size-3" /> Reconnect feed
                    </button>
                  ) : null}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <aside className="flex min-h-0 flex-col gap-3">
        <section className="rounded-lg border border-zinc-200 bg-white p-3" aria-label="Stream and recording">
          <div className="flex items-center gap-2 text-sm">
            <Radio className={`size-4 ${vmixState.streaming ? "text-red-600" : "text-zinc-400"}`} />
            <span className="flex-1 font-medium">{vmixState.streaming ? "On air" : "Not streaming"}</span>
            {vmixState.streaming
              ? <ConfirmButton variant="outline" className="h-8 px-2 text-xs" label="Stop" confirmTitle="Stop the stream?" confirmText="People watching online will see the stream end." confirmLabel="Stop stream" onConfirm={() => send({ type: "vmixStreaming", on: false })} />
              : <ConfirmButton variant="default" className="h-8 px-2 text-xs" label="Go live" confirmTitle="Start the stream?" confirmText="vMix starts streaming with its saved settings (YouTube)." confirmLabel="Go live" onConfirm={() => send({ type: "vmixStreaming", on: true })} />}
          </div>
          <div className="mt-2 flex items-center gap-2 text-sm">
            <Circle className={`size-4 ${vmixState.recording ? "fill-red-600 text-red-600" : "text-zinc-400"}`} />
            <span className="flex-1 font-medium">{vmixState.recording ? "Recording" : "Not recording"}</span>
            {vmixState.recording
              ? <ConfirmButton variant="outline" className="h-8 px-2 text-xs" label="Stop" confirmTitle="Stop recording?" confirmText="The recording file is finished and saved." confirmLabel="Stop recording" onConfirm={() => send({ type: "vmixRecording", on: false })} />
              : <Button className="h-8 px-2 text-xs" onClick={() => send({ type: "vmixRecording", on: true })}>Record</Button>}
          </div>
        </section>

        {master ? (
          <section className="rounded-lg border border-zinc-200 bg-white p-3" aria-label="Sound">
            <div className="flex items-center gap-2 text-sm">
              {master.muted ? <VolumeX className="size-4 text-red-600" /> : <Volume2 className="size-4 text-zinc-400" />}
              <span className="flex-1 font-medium">{master.muted ? "Sound off" : "Sound on"}</span>
              <Button className="h-8 px-2 text-xs" onClick={() => setSoundOpen(true)}>Inputs</Button>
              <Button className="h-8 px-2 text-xs" onClick={() => send({ type: "vmixSound", on: master.muted })}>{master.muted ? "Turn on" : "Mute"}</Button>
            </div>
            <div className="mt-2"><Meter level={master.level} muted={master.muted} /></div>
          </section>
        ) : null}

        {state.settings.apps?.timer === false ? null : <section className="rounded-lg border border-zinc-200 bg-white p-3" aria-label="Timer">
          <div className="text-[11px] font-semibold uppercase tracking-wider text-zinc-500">Timer</div>
          <div className="mt-1 flex items-baseline justify-between gap-2">
            <span className="truncate text-sm font-medium">{timerLive ? view.current?.title : state.plan.name}</span>
            <span className={`tabular-nums text-xl font-semibold ${view.status === "overrun" ? "text-red-700 dark:text-red-400" : ""}`}>{timerLive ? formatStageTime(Math.max(0, view.timeLeftMs)) : "--:--"}</span>
          </div>
          {timerLive && view.next ? <div className="truncate text-xs text-zinc-500">Next: {view.next.title}</div> : null}
        </section>}

        <section className="flex min-h-0 flex-1 flex-col rounded-lg border border-zinc-200 bg-white p-3" aria-label="On top of the picture">
          <div className="flex items-center gap-1.5 text-sm font-semibold"><Layers className="size-4" /> On top of the picture</div>
          <p className="mt-0.5 text-[11px] text-zinc-500">Tap to show, tap again to take off.</p>
          <div className="mt-2 grid min-h-0 grid-cols-[minmax(0,1fr)] gap-1.5 overflow-y-auto">
            {onTop.length ? onTop.map((input) => {
              const on = showing.has(input.number);
              return (
                <div key={input.key} className="flex gap-1">
                <Button variant={on ? "default" : "outline"} className="h-auto min-w-0 flex-1 justify-start py-2 text-left" aria-pressed={on} onClick={() => send({ type: "vmixOnTop", key: input.key, on: !on })}>
                  <span className="min-w-0 flex-1 truncate">{input.name}</span>
                  <span className="shrink-0 text-[10px] opacity-60">{on ? "On" : `Ch ${input.channel}`}</span>
                </Button>
                {input.texts ? <Button size="icon" className="h-auto shrink-0" aria-label={`Change the words on ${input.name}`} title="Change the words" onClick={() => setWordsKey(input.key)}><Pencil className="size-3.5" /></Button> : null}
                </div>
              );
            }) : <p className="text-xs text-zinc-500">Nothing set as On top yet. Use Arrange inputs.</p>}
          </div>
          <div className="mt-3 grid gap-1.5">
            <Button variant="outline" className="border-red-300 text-red-700 dark:border-red-900 dark:text-red-400" onClick={() => send({ type: "vmixClearOnTop" })}><Undo2 className="size-4" /> Clear everything on top</Button>
            <Button variant="destructive" disabled={!camera} title={camera ? `Shows ${camera.name}` : "Set an input as a camera in Arrange inputs"} onClick={() => send({ type: "vmixBackToCamera" })}><Camera className="size-4" /> Back to camera</Button>
          </div>
        </section>
      </aside>
    </div>

      <SoundDialog state={state} open={soundOpen} onOpenChange={setSoundOpen} />
      <PlayerDialog input={vmix.inputs.find((input) => input.key === playerKey)} live={live?.key === playerKey} onClose={() => setPlayerKey(null)} />
      <WordsDialog input={vmix.inputs.find((input) => input.key === wordsKey)} showing={vmix.inputs.some((input) => input.key === wordsKey && showing.has(input.number))} onClose={() => setWordsKey(null)} />
      <ArrangeInputsDialog state={state} open={arrangeOpen} onOpenChange={setArrangeOpen} />
      <VideoSettingsDialog state={state} devices={devices} open={videoOpen} onOpenChange={setVideoOpen} />
    </div>
  );
}
