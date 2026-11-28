import { AlertTriangle, Camera, Circle, Layers, Radio, RefreshCw, Settings2, Undo2, Video } from "lucide-react";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import type { AppState } from "../../shared/ipc";
import { GROUP_LABELS, pickVideoDevice, type ArrangedInput, type InputGroup } from "../../shared/vmix";
import { formatStageTime } from "../shared/format";
import { Button, Dialog, DialogContent, DialogDescription, DialogTitle, Input } from "../shared/ui";
import { ArrangeInputsDialog } from "./arrange-inputs";
import { isLiveView, send } from "./common";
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
  const connect = () => send({ type: "saveSettings", settings: { ...state.settings, vmix: { ...state.settings.vmix, enabled: true, url: url.trim() || "http://127.0.0.1:8088", inputs: state.settings.vmix?.inputs ?? {} } } });
  return (
    <div className="mx-auto mt-16 max-w-lg rounded-xl border border-zinc-200 bg-white p-6">
      <h2 className="text-lg font-semibold">Stream console</h2>
      <p className="mt-1 text-sm text-zinc-500">
        Big, plain buttons for vMix: pick what's next, check it in Preview, then Take. Graphics on top have their own row, so a camera can never end up covering the picture.
      </p>
      <ol className="mt-4 list-decimal space-y-1 pl-5 text-sm text-zinc-600">
        <li>In vMix, open Settings, Web Controller, and tick Enable (port 8088).</li>
        <li>Keep vMix open on this laptop, then press Connect.</li>
      </ol>
      <label className="mt-4 grid gap-1 text-xs font-medium">vMix address
        <Input value={url} onChange={(event) => setUrl(event.target.value)} aria-label="vMix address" />
      </label>
      {state.vmix.enabled && state.vmix.error ? <p className="mt-3 text-sm text-amber-700 dark:text-amber-400" role="status">{state.vmix.error}</p> : null}
      <div className="mt-4 flex gap-2">
        <Button variant="default" onClick={connect}>{state.vmix.enabled ? "Try again" : "Connect"}</Button>
        {state.vmix.enabled ? <Button variant="outline" onClick={() => send({ type: "saveSettings", settings: { ...state.settings, vmix: { url: state.vmix.url, ...state.settings.vmix, enabled: false, inputs: state.settings.vmix?.inputs ?? {} } } })}>Switch off</Button> : null}
      </div>
    </div>
  );
}

export function StreamView({ state }: { state: AppState }) {
  const [tab, setTab] = useState<Tab>("all");
  const [arrangeOpen, setArrangeOpen] = useState(false);
  const [videoOpen, setVideoOpen] = useState(false);
  const vmix = state.vmix;
  const vmixState = vmix.state;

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

  if (!vmix.enabled || !vmix.connected || !vmixState) return <ConnectPanel state={state} />;

  const byNumber = (number: number) => vmix.inputs.find((input) => input.number === number);
  const preview = byNumber(vmixState.preview);
  const live = byNumber(vmixState.active);
  const pickable = vmix.inputs.filter((input) => input.group !== "ontop" && input.group !== "hidden");
  const shown = pickable.filter((input) => tab === "all" || input.group === tab);
  const onTop = vmix.inputs.filter((input) => input.group === "ontop");
  const showing = new Set(vmixState.overlays.filter((value): value is number => value !== null));
  const view = state.view;
  const timerLive = isLiveView(state);

  return (
    <div className="grid min-h-0 flex-1 grid-cols-[1fr_260px] gap-3 p-3" aria-label="Stream console">
      <div className="flex min-h-0 min-w-0 flex-col gap-3">
        {vmix.strays.length ? (
          <div className="flex items-center gap-3 rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-900 dark:bg-red-950 dark:text-red-200" role="alert">
            <AlertTriangle className="size-4 shrink-0" />
            <span className="flex-1">{vmix.strays.map((input) => input.name).join(" and ")} {vmix.strays.length === 1 ? "is" : "are"} on an overlay, covering the picture. That's what makes the stream look black or stuck.</span>
            <Button size="sm" variant="destructive" onClick={() => send({ type: "vmixClearOnTop" })}>Fix it</Button>
          </div>
        ) : null}

        <div className="mx-auto grid w-full max-w-[860px] grid-cols-[1fr_auto_1fr] items-center gap-3">
          <figure className="min-w-0">
            <figcaption className="mb-1 flex justify-between text-[11px] text-zinc-500"><span>PREVIEW · only you see this</span><span className="truncate pl-2 font-medium text-zinc-700">{preview?.name}</span></figcaption>
            <Pane role="Preview" input={preview} version={preview ? vmix.thumbs[preview.key] : undefined} feed={previewFeed} className="rounded-lg ring-2 ring-green-600" />
          </figure>
          <div className="grid gap-2">
            <Button variant="default" className="h-14 w-24 text-base font-semibold" disabled={!preview || preview.number === live?.number} onClick={() => send({ type: "vmixTake", transition: "Cut" })}>Take</Button>
            <Button className="h-10 w-24" disabled={!preview || preview.number === live?.number} onClick={() => send({ type: "vmixTake", transition: "Fade" })}>Fade</Button>
          </div>
          <figure className="min-w-0">
            <figcaption className="mb-1 flex justify-between text-[11px] text-zinc-500"><span className="font-semibold text-red-700 dark:text-red-400">LIVE{vmixState.streaming ? " · on the stream" : ""}</span><span className="truncate pl-2 font-medium text-zinc-700">{live?.name}</span></figcaption>
            <div className="relative">
              <Pane role="Live" input={live} version={live ? vmix.thumbs[live.key] : undefined} feed={liveFeed} className="rounded-lg ring-2 ring-red-600" />
              {vmixState.fadeToBlack ? <div className="absolute inset-0 flex items-center justify-center rounded-lg bg-black/90 text-sm font-semibold text-[#fafafa]">Faded to black</div> : null}
              {showing.size ? (
                <div className="absolute bottom-1.5 left-1.5 right-1.5 flex flex-wrap gap-1">
                  {[...showing].map((number) => <span key={number} className="rounded bg-black/70 px-1.5 py-0.5 text-[10px] text-[#fafafa]">+ {byNumber(number)?.name ?? `Input ${number}`}</span>)}
                </div>
              ) : null}
            </div>
          </figure>
        </div>

        {videoNote ? (
          <div className="mx-auto flex w-full max-w-[860px] items-center gap-2 text-xs text-zinc-500" role="status">
            {videoNote === "external" ? (
              <>
                <span className="flex-1">Video needs vMix's External output, which is off. Showing still pictures.</span>
                <Button size="sm" variant="outline" className="h-7" onClick={() => send({ type: "vmixExternal", on: true })}>Turn on</Button>
              </>
            ) : <span className="flex-1">{videoNote} Showing still pictures.</span>}
          </div>
        ) : null}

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
          <div className="grid grid-cols-[repeat(auto-fill,minmax(150px,1fr))] gap-2" aria-label="Inputs">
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
                      <div className="truncate text-[11px] text-zinc-500">{GROUP_LABELS[input.group as Exclude<InputGroup, "hidden">]}</div>
                    </div>
                  </button>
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
          <div className="mt-2 grid min-h-0 gap-1.5 overflow-y-auto">
            {onTop.length ? onTop.map((input) => {
              const on = showing.has(input.number);
              return (
                <Button key={input.key} variant={on ? "default" : "outline"} className="h-auto justify-start py-2 text-left" aria-pressed={on} onClick={() => send({ type: "vmixOnTop", key: input.key, on: !on })}>
                  <span className="min-w-0 flex-1 truncate">{input.name}</span>
                  <span className="shrink-0 text-[10px] opacity-60">{on ? "On" : `Ch ${input.channel}`}</span>
                </Button>
              );
            }) : <p className="text-xs text-zinc-500">Nothing set as On top yet. Use Arrange inputs.</p>}
          </div>
          <div className="mt-3 grid gap-1.5">
            <Button variant="outline" className="border-red-300 text-red-700 dark:border-red-900 dark:text-red-400" onClick={() => send({ type: "vmixClearOnTop" })}><Undo2 className="size-4" /> Clear everything on top</Button>
            <Button variant="destructive" onClick={() => send({ type: "vmixBackToCamera" })}><Camera className="size-4" /> Back to camera</Button>
          </div>
        </section>
      </aside>

      <ArrangeInputsDialog state={state} open={arrangeOpen} onOpenChange={setArrangeOpen} />
      <VideoSettingsDialog state={state} devices={devices} open={videoOpen} onOpenChange={setVideoOpen} />
    </div>
  );
}
